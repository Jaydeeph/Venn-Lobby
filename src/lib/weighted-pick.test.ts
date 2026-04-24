import { describe, it, expect } from 'vitest';
import { weightedPick } from './weighted-pick';

describe('weightedPick', () => {
  it('returns null for an empty array', () => {
    expect(weightedPick([], () => 1)).toBeNull();
  });

  it('returns the only item when given a single-item array', () => {
    const items = [{ id: 'a' }];
    expect(weightedPick(items, () => 5)).toBe(items[0]);
  });

  it('returns null when all weights are zero', () => {
    const items = [{ id: 'a' }, { id: 'b' }];
    expect(weightedPick(items, () => 0)).toBeNull();
  });

  it('treats negative weights as zero', () => {
    const items = [
      { id: 'a', w: -10 },
      { id: 'b', w: 5 },
    ];
    expect(weightedPick(items, (x) => x.w, () => 0.999)).toEqual({ id: 'b', w: 5 });
  });

  it('picks proportionally to weight using the injected rng', () => {
    const items = [
      { id: 'a', w: 1 },
      { id: 'b', w: 3 },
    ];
    // total = 4. rng=0.1 → cumulative 0.4, falls into a (0..1).
    expect(weightedPick(items, (x) => x.w, () => 0.1)?.id).toBe('a');
    // rng=0.5 → cumulative 2.0, falls into b (1..4).
    expect(weightedPick(items, (x) => x.w, () => 0.5)?.id).toBe('b');
    // rng=0.99 → cumulative 3.96, still in b.
    expect(weightedPick(items, (x) => x.w, () => 0.99)?.id).toBe('b');
  });

  it('selects roughly proportionally to weights over many trials', () => {
    const items = [
      { id: 'a', w: 1 },
      { id: 'b', w: 9 },
    ];
    let aCount = 0;
    const trials = 10000;
    for (let i = 0; i < trials; i++) {
      if (weightedPick(items, (x) => x.w)?.id === 'a') aCount++;
    }
    // Expected ~10%. Allow a wide band.
    expect(aCount / trials).toBeGreaterThan(0.07);
    expect(aCount / trials).toBeLessThan(0.13);
  });
});
