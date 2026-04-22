import { recencyWeight, RECENCY_RECENT } from './recency';
import {
  DEFAULT_SCORING_WEIGHTS,
  type Candidate,
  type GameMetadataLite,
  type MemberLibrary,
  type PreferenceProfile,
  type ScoreBreakdown,
  type ScoredGame,
  type ScoringWeights,
} from './types';

const TOP_TAG_COUNT = 10;

function clamp01(x: number): number {
  if (!Number.isFinite(x)) return 0;
  if (x < 0) return 0;
  if (x > 1) return 1;
  return x;
}

export function genreCompatibility(
  meta: GameMetadataLite,
  profiles: PreferenceProfile[],
): number {
  if (profiles.length === 0) return 0;
  const topTags = [...meta.tags].sort((a, b) => b.count - a.count).slice(0, TOP_TAG_COUNT);
  let sum = 0;
  for (const p of profiles) {
    let genreFit = 0;
    for (const g of meta.genres) {
      genreFit += p.genreAffinity[g.description] ?? 0;
    }
    let tagFit = 0;
    for (const t of topTags) {
      tagFit += p.tagAffinity[t.name] ?? 0;
    }
    const combined = 0.5 * genreFit + 0.5 * tagFit;
    sum += combined;
  }
  return clamp01(sum / profiles.length);
}

export function rawPlaytimeScore(
  appId: number,
  members: MemberLibrary[],
): number {
  let sum = 0;
  for (const m of members) {
    const g = m.games.find((x) => x.appId === appId);
    if (!g) continue;
    const hours = g.playtimeForever / 60;
    sum += Math.log2(1 + hours);
  }
  return sum;
}

export function collectivePlaytimeSignal(
  appId: number,
  members: MemberLibrary[],
  poolMax: number,
): number {
  const raw = rawPlaytimeScore(appId, members);
  if (poolMax <= 0) return 0;
  return clamp01(raw / poolMax);
}

export function recencyBonus(
  appId: number,
  members: MemberLibrary[],
): number {
  let max = 0;
  for (const m of members) {
    const g = m.games.find((x) => x.appId === appId);
    const w = g ? recencyWeight(g.playtime2Weeks, g.playtimeForever) : 0;
    if (w > max) max = w;
  }
  return clamp01(max / RECENCY_RECENT);
}

export function engagementBalance(
  appId: number,
  members: MemberLibrary[],
): number {
  const times = members.map((m) => {
    const g = m.games.find((x) => x.appId === appId);
    return g ? g.playtimeForever / 60 : 0;
  });
  const total = times.reduce((s, v) => s + v, 0);
  // Unplayed game: no evidence of one-person dominance. Return 1.0 rather
  // than penalising — consistent with noveltyFactor's behaviour in the same
  // edge case.
  if (total === 0) return 1;
  const mean = total / times.length;
  const variance = times.reduce((s, v) => s + (v - mean) ** 2, 0) / times.length;
  const std = Math.sqrt(variance);
  const cv = std / mean;
  return clamp01(1 - cv);
}

export function noveltyFactor(
  appId: number,
  members: MemberLibrary[],
): number {
  let fracSum = 0;
  let countedMembers = 0;
  for (const m of members) {
    const total = m.games.reduce((s, g) => s + g.playtimeForever, 0);
    if (total <= 0) continue;
    const g = m.games.find((x) => x.appId === appId);
    const gameTime = g ? g.playtimeForever : 0;
    fracSum += gameTime / total;
    countedMembers++;
  }
  if (countedMembers === 0) return 1;
  return clamp01(1 - fracSum / countedMembers);
}

export function qualityFloor(meta: GameMetadataLite): number {
  const base = meta.metacriticScore !== null ? meta.metacriticScore / 100 : 0.7;
  return clamp01(base);
}

export function scoreCandidates(
  candidates: Candidate[],
  members: MemberLibrary[],
  profiles: Map<string, PreferenceProfile>,
  metadataByAppId: Map<number, GameMetadataLite>,
  weights: ScoringWeights = DEFAULT_SCORING_WEIGHTS,
): ScoredGame[] {
  if (candidates.length === 0) return [];

  const profileList = members
    .map((m) => profiles.get(m.steamId))
    .filter((p): p is PreferenceProfile => p !== undefined);

  let poolMax = 0;
  for (const c of candidates) {
    const raw = rawPlaytimeScore(c.appId, members);
    if (raw > poolMax) poolMax = raw;
  }

  const scored: ScoredGame[] = [];
  for (const c of candidates) {
    const meta = metadataByAppId.get(c.appId);
    if (!meta) continue;
    const breakdown: ScoreBreakdown = {
      genreCompatibility: genreCompatibility(meta, profileList),
      collectivePlaytime: collectivePlaytimeSignal(c.appId, members, poolMax),
      recencyBonus: recencyBonus(c.appId, members),
      engagementBalance: engagementBalance(c.appId, members),
      noveltyFactor: noveltyFactor(c.appId, members),
      qualityFloor: qualityFloor(meta),
    };
    const total =
      weights.genreCompatibility * breakdown.genreCompatibility +
      weights.collectivePlaytime * breakdown.collectivePlaytime +
      weights.recencyBonus * breakdown.recencyBonus +
      weights.engagementBalance * breakdown.engagementBalance +
      weights.noveltyFactor * breakdown.noveltyFactor +
      weights.qualityFloor * breakdown.qualityFloor;
    scored.push({
      appId: c.appId,
      matchPercent: Math.round(clamp01(total) * 100),
      breakdown,
    });
  }

  scored.sort((a, b) => b.matchPercent - a.matchPercent);
  return scored;
}
