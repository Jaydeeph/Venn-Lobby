export const RECENCY_RECENT = 2.0;
export const RECENCY_PLAYED = 1.0;
export const RECENCY_NEVER = 0.05;

export function recencyWeight(
  playtime2Weeks: number,
  playtimeForever: number,
): number {
  if (playtime2Weeks > 0) return RECENCY_RECENT;
  if (playtimeForever > 0) return RECENCY_PLAYED;
  return RECENCY_NEVER;
}
