export const MULTIPLAYER_CATEGORY_IDS = new Set<number>([1, 9, 27, 36, 37, 38, 39, 49]);
export const COOP_CATEGORY_IDS = new Set<number>([9, 38, 39]);
export const PVP_CATEGORY_IDS = new Set<number>([36, 49]);
export const MMO_TAG_NAME = 'Massively Multiplayer';

export function isMultiplayer(
  categories: Array<{ id: number; description: string }>,
): boolean {
  for (const c of categories) {
    if (MULTIPLAYER_CATEGORY_IDS.has(c.id)) return true;
  }
  return false;
}

export function classifyMode(
  categories: Array<{ id: number; description: string }>,
  tags: Array<{ name: string; count: number }>,
): { coop: boolean; pvp: boolean; mmo: boolean } {
  let coop = false;
  let pvp = false;
  let mmo = false;
  for (const c of categories) {
    if (COOP_CATEGORY_IDS.has(c.id)) coop = true;
    if (PVP_CATEGORY_IDS.has(c.id)) pvp = true;
  }
  for (const t of tags) {
    if (t.name === MMO_TAG_NAME) {
      mmo = true;
      break;
    }
  }
  return { coop, pvp, mmo };
}
