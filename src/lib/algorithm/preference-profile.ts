import { recencyWeight } from './recency';
import { COOP_CATEGORY_IDS, PVP_CATEGORY_IDS, MMO_TAG_NAME } from './multiplayer';
import type {
  GameMetadataLite,
  MemberLibraryEntry,
  PreferenceProfile,
} from './types';

function normalize(raw: Record<string, number>): Record<string, number> {
  const total = Object.values(raw).reduce((s, v) => s + v, 0);
  if (total <= 0) return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (v > 0) out[k] = v / total;
  }
  return out;
}

export function buildPreferenceProfile(
  library: MemberLibraryEntry[],
  metadataByAppId: Map<number, GameMetadataLite>,
): PreferenceProfile {
  const genreRaw: Record<string, number> = {};
  const tagRaw: Record<string, number> = {};
  let coopRaw = 0;
  let pvpRaw = 0;
  let mmoRaw = 0;

  for (const entry of library) {
    const meta = metadataByAppId.get(entry.appId);
    if (!meta) continue;

    const hours = entry.playtimeForever / 60;
    const recency = recencyWeight(entry.playtime2Weeks, entry.playtimeForever);
    const weight = Math.log2(1 + hours) * recency;
    if (weight <= 0) continue;

    for (const g of meta.genres) {
      genreRaw[g.description] = (genreRaw[g.description] ?? 0) + weight;
    }

    const tagVoteSum = meta.tags.reduce((s, t) => s + t.count, 0);
    if (tagVoteSum > 0) {
      for (const t of meta.tags) {
        const share = t.count / tagVoteSum;
        tagRaw[t.name] = (tagRaw[t.name] ?? 0) + weight * share;
      }
    }

    let hasCoop = false;
    let hasPvp = false;
    for (const c of meta.categories) {
      if (COOP_CATEGORY_IDS.has(c.id)) hasCoop = true;
      if (PVP_CATEGORY_IDS.has(c.id)) hasPvp = true;
    }
    const hasMmo = meta.tags.some((t) => t.name === MMO_TAG_NAME);
    if (hasCoop) coopRaw += weight;
    if (hasPvp) pvpRaw += weight;
    if (hasMmo) mmoRaw += weight;
  }

  const modeTotal = coopRaw + pvpRaw + mmoRaw;
  const multiplayerMode =
    modeTotal > 0
      ? {
          coop: coopRaw / modeTotal,
          pvp: pvpRaw / modeTotal,
          mmo: mmoRaw / modeTotal,
        }
      : { coop: 0, pvp: 0, mmo: 0 };

  return {
    genreAffinity: normalize(genreRaw),
    tagAffinity: normalize(tagRaw),
    multiplayerMode,
  };
}
