import { COOP_CATEGORY_IDS, PVP_CATEGORY_IDS } from '@/lib/algorithm/multiplayer';

export interface Recommendation {
  appId: number;
  name: string | null;
  matchPercent: number;
  categories: Array<{ id: number; description: string }>;
  breakdown: {
    genreCompatibility: number;
    collectivePlaytime: number;
    recencyBonus: number;
    engagementBalance: number;
    noveltyFactor: number;
    qualityFloor: number;
  };
}

export type FilterMode = 'all' | 'coop' | 'pvp';
export type SortOrder = 'match' | 'novelty' | 'alpha';

export interface FilterOptions {
  mode: FilterMode;
  unplayedOnly: boolean;
}

function hasAnyCategory(
  categories: Recommendation['categories'],
  ids: ReadonlySet<number>,
): boolean {
  for (const c of categories) {
    if (ids.has(c.id)) return true;
  }
  return false;
}

export function filterRecommendations<T extends Recommendation>(
  recs: T[],
  opts: FilterOptions,
): T[] {
  return recs.filter((r) => {
    if (opts.mode === 'coop' && !hasAnyCategory(r.categories, COOP_CATEGORY_IDS)) {
      return false;
    }
    if (opts.mode === 'pvp' && !hasAnyCategory(r.categories, PVP_CATEGORY_IDS)) {
      return false;
    }
    if (opts.unplayedOnly && r.breakdown.collectivePlaytime > 0) {
      return false;
    }
    return true;
  });
}

export function sortRecommendations<T extends Recommendation>(
  recs: T[],
  order: SortOrder,
): T[] {
  const copy = [...recs];
  if (order === 'novelty') {
    copy.sort((a, b) => b.breakdown.noveltyFactor - a.breakdown.noveltyFactor);
  } else if (order === 'alpha') {
    copy.sort((a, b) => {
      if (a.name === null && b.name === null) return 0;
      if (a.name === null) return 1;
      if (b.name === null) return -1;
      return a.name.localeCompare(b.name);
    });
  }
  // 'match' → no-op, preserves caller's order
  return copy;
}
