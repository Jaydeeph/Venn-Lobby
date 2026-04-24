import { isMultiplayer } from './multiplayer';
import {
  DEFAULT_DISCOVERY_WEIGHTS,
  type DiscoveredGameScored,
  type DiscoveryScoreBreakdown,
  type DiscoveryWeights,
  type GameMetadataLite,
  type PreferenceProfile,
} from './types';

export function selectDiscoveryCandidates(
  metadataByAppId: ReadonlyMap<number, GameMetadataLite>,
  ownedAppIds: ReadonlySet<number>,
): GameMetadataLite[] {
  const out: GameMetadataLite[] = [];
  for (const [appId, meta] of metadataByAppId.entries()) {
    if (ownedAppIds.has(appId)) continue;
    if (!isMultiplayer(meta.categories)) continue;
    out.push(meta);
  }
  return out;
}

const TOP_TAG_COUNT = 10;

function clamp01(x: number): number {
  if (!Number.isFinite(x)) return 0;
  if (x < 0) return 0;
  if (x > 1) return 1;
  return x;
}

function genreTagFit(meta: GameMetadataLite, profile: PreferenceProfile): number {
  let genre = 0;
  for (const g of meta.genres) {
    genre += profile.genreAffinity[g.description] ?? 0;
  }
  const topTags = [...meta.tags].sort((a, b) => b.count - a.count).slice(0, TOP_TAG_COUNT);
  let tag = 0;
  for (const t of topTags) {
    tag += profile.tagAffinity[t.name] ?? 0;
  }
  return clamp01(0.5 * genre + 0.5 * tag);
}

function qualityFloor(meta: GameMetadataLite): number {
  const base = meta.metacriticScore !== null ? meta.metacriticScore / 100 : 0.7;
  return clamp01(base);
}

export function scoreDiscoveryCandidates(
  candidates: GameMetadataLite[],
  aggregateProfile: PreferenceProfile,
  weights: DiscoveryWeights = DEFAULT_DISCOVERY_WEIGHTS,
): DiscoveredGameScored[] {
  const scored: DiscoveredGameScored[] = candidates.map((meta) => {
    const breakdown: DiscoveryScoreBreakdown = {
      genreTagFit: genreTagFit(meta, aggregateProfile),
      qualityFloor: qualityFloor(meta),
    };
    const total =
      weights.genreTagFit * breakdown.genreTagFit +
      weights.qualityFloor * breakdown.qualityFloor;
    return {
      appId: meta.appId,
      matchPercent: Math.round(clamp01(total) * 100),
      breakdown,
    };
  });
  scored.sort((a, b) => b.matchPercent - a.matchPercent);
  return scored;
}
