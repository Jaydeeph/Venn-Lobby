import { describe, it, expect } from 'vitest';
import { explainMatch } from './explain';
import type { ScoredGame } from './types';

function scored(
  breakdown: Partial<ScoredGame['breakdown']>,
  matchPercent = 80,
): ScoredGame {
  return {
    appId: 1,
    matchPercent,
    breakdown: {
      genreCompatibility: 0,
      collectivePlaytime: 0,
      recencyBonus: 0,
      engagementBalance: 0,
      noveltyFactor: 0,
      qualityFloor: 0,
      ...breakdown,
    },
  };
}

describe('explainMatch', () => {
  it('picks the top 2 components by raw breakdown value', () => {
    const out = explainMatch(
      scored({
        genreCompatibility: 0.9,
        collectivePlaytime: 0.2,
        recencyBonus: 0.8,
        qualityFloor: 0.1,
      }),
    );
    expect(out.toLowerCase()).toContain('tastes');
    expect(out.toLowerCase()).toContain('fortnight');
  });

  it('ends with a period', () => {
    const out = explainMatch(
      scored({ genreCompatibility: 1, qualityFloor: 0.9 }),
    );
    expect(out).toMatch(/\.$/);
  });

  it('handles all-zero breakdown gracefully', () => {
    const out = explainMatch(scored({}, 0));
    expect(typeof out).toBe('string');
    expect(out.length).toBeGreaterThan(0);
  });

  it('uses "critically acclaimed" when qualityFloor ≥ 0.85', () => {
    const out = explainMatch(
      scored({ genreCompatibility: 0.9, qualityFloor: 0.95 }),
    );
    expect(out.toLowerCase()).toContain('critically acclaimed');
  });

  it('uses "one person dominates" phrasing for low engagementBalance as top-2', () => {
    const out = explainMatch(
      scored({ genreCompatibility: 0.9, engagementBalance: 0.1 }),
    );
    expect(out.toLowerCase()).toContain('dominates');
  });
});
