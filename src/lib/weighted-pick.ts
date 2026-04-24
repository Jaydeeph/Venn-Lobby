/**
 * Pure weighted-random selection. Deterministic when `rng` is injected.
 *
 * Returns null if the list is empty or all resolved weights are <= 0.
 * Negative or non-finite weights are coerced to 0.
 */
export function weightedPick<T>(
  items: readonly T[],
  weightFn: (item: T) => number,
  rng: () => number = Math.random,
): T | null {
  if (items.length === 0) return null;

  const weights: number[] = [];
  let total = 0;
  for (const item of items) {
    const raw = weightFn(item);
    const w = Number.isFinite(raw) && raw > 0 ? raw : 0;
    weights.push(w);
    total += w;
  }
  if (total <= 0) return null;

  const target = rng() * total;
  let cumulative = 0;
  for (let i = 0; i < items.length; i++) {
    cumulative += weights[i];
    if (target < cumulative) return items[i];
  }
  // Fallback for rng=1.0 floating-point edge case.
  return items[items.length - 1];
}
