import { MULTIPLAYER_CATEGORY_IDS } from '@/lib/algorithm/multiplayer';

export interface SpinGame {
  appId: number;
  name: string | null;
  iconUrl: string | null;
  playtimeForever: number;
  playtime2Weeks: number;
  categories?: Array<{ id: number; description: string }>;
  isFree?: boolean;
}

export interface ChipState {
  recent: boolean;
  multiplayer: boolean;
  free: boolean;
}

export type SpinSort = 'most-played' | 'recently-played' | 'alphabetical';

export function applySearch<T extends SpinGame>(games: readonly T[], query: string): T[] {
  const trimmed = query.trim().toLowerCase();
  if (trimmed === '') return [...games];
  return games.filter((g) => g.name !== null && g.name.toLowerCase().includes(trimmed));
}

export function applyChips<T extends SpinGame>(games: readonly T[], chips: ChipState): T[] {
  return games.filter((g) => {
    if (chips.recent && !(g.playtime2Weeks > 0)) return false;
    if (chips.multiplayer) {
      const cats = g.categories;
      if (!cats || cats.length === 0) return false;
      let any = false;
      for (const c of cats) {
        if (MULTIPLAYER_CATEGORY_IDS.has(c.id)) {
          any = true;
          break;
        }
      }
      if (!any) return false;
    }
    if (chips.free && g.isFree !== true) return false;
    return true;
  });
}

function compareName(a: string | null, b: string | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a.localeCompare(b, undefined, { sensitivity: 'base' });
}

export function applySort<T extends SpinGame>(games: readonly T[], sort: SpinSort): T[] {
  const copy = [...games];
  if (sort === 'most-played') {
    copy.sort((a, b) => {
      if (a.name === null && b.name !== null) return 1;
      if (b.name === null && a.name !== null) return -1;
      const diff = b.playtimeForever - a.playtimeForever;
      if (diff !== 0) return diff;
      return compareName(a.name, b.name);
    });
  } else if (sort === 'recently-played') {
    copy.sort((a, b) => {
      if (a.name === null && b.name !== null) return 1;
      if (b.name === null && a.name !== null) return -1;
      const d2 = b.playtime2Weeks - a.playtime2Weeks;
      if (d2 !== 0) return d2;
      const dF = b.playtimeForever - a.playtimeForever;
      if (dF !== 0) return dF;
      return compareName(a.name, b.name);
    });
  } else {
    copy.sort((a, b) => compareName(a.name, b.name));
  }
  return copy;
}
