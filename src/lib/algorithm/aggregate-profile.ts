import type { PreferenceProfile } from './types';

function meanRecord(records: Record<string, number>[]): Record<string, number> {
  if (records.length === 0) return {};
  const sums: Record<string, number> = {};
  for (const r of records) {
    for (const [k, v] of Object.entries(r)) {
      sums[k] = (sums[k] ?? 0) + v;
    }
  }
  const out: Record<string, number> = {};
  const n = records.length;
  for (const [k, v] of Object.entries(sums)) {
    out[k] = v / n;
  }
  return out;
}

function renormalise(record: Record<string, number>): Record<string, number> {
  const total = Object.values(record).reduce((s, v) => s + v, 0);
  if (total <= 0) return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(record)) {
    if (v > 0) out[k] = v / total;
  }
  return out;
}

export function buildAggregateProfile(
  profiles: PreferenceProfile[],
): PreferenceProfile {
  if (profiles.length === 0) {
    return {
      genreAffinity: {},
      tagAffinity: {},
      multiplayerMode: { coop: 0, pvp: 0, mmo: 0 },
    };
  }

  const meanGenre = meanRecord(profiles.map((p) => p.genreAffinity));
  const meanTag = meanRecord(profiles.map((p) => p.tagAffinity));

  const n = profiles.length;
  const meanCoop = profiles.reduce((s, p) => s + p.multiplayerMode.coop, 0) / n;
  const meanPvp = profiles.reduce((s, p) => s + p.multiplayerMode.pvp, 0) / n;
  const meanMmo = profiles.reduce((s, p) => s + p.multiplayerMode.mmo, 0) / n;

  return {
    genreAffinity: renormalise(meanGenre),
    tagAffinity: renormalise(meanTag),
    // multiplayerMode is intentionally not renormalised: it's a blend, not
    // a distribution. A user with no mode signal correctly dilutes the mean.
    multiplayerMode: { coop: meanCoop, pvp: meanPvp, mmo: meanMmo },
  };
}
