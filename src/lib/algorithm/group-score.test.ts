import { describe, it, expect } from 'vitest';
import {
  scoreCandidates,
  genreCompatibility,
  rawPlaytimeScore,
  collectivePlaytimeSignal,
  recencyBonus,
  engagementBalance,
  noveltyFactor,
  qualityFloor,
} from './group-score';
import type {
  Candidate,
  GameMetadataLite,
  MemberLibrary,
  PreferenceProfile,
} from './types';

function meta(
  appId: number,
  opts: Partial<GameMetadataLite> = {},
): GameMetadataLite {
  return {
    appId,
    genres: opts.genres ?? [],
    categories: opts.categories ?? [],
    tags: opts.tags ?? [],
    metacriticScore: opts.metacriticScore ?? null,
  };
}

function profile(
  genres: Record<string, number> = {},
  tags: Record<string, number> = {},
): PreferenceProfile {
  return {
    genreAffinity: genres,
    tagAffinity: tags,
    multiplayerMode: { coop: 0, pvp: 0, mmo: 0 },
  };
}

describe('genreCompatibility', () => {
  it('returns 0 when no genre overlap', () => {
    const m = meta(1, { genres: [{ id: '1', description: 'Action' }] });
    const p = profile({ Strategy: 1 });
    expect(genreCompatibility(m, [p])).toBe(0);
  });

  it('averages across members', () => {
    const m = meta(1, { genres: [{ id: '1', description: 'Action' }] });
    const p1 = profile({ Action: 0.8 });
    const p2 = profile({ Action: 0.2 });
    // combined_1 = 0.5*0.8 + 0.5*0 = 0.4
    // combined_2 = 0.5*0.2 + 0.5*0 = 0.1
    // avg = 0.25
    expect(genreCompatibility(m, [p1, p2])).toBeCloseTo(0.25, 3);
  });

  it('blends genre + tag affinity 50/50', () => {
    const m = meta(1, {
      genres: [{ id: '1', description: 'Action' }],
      tags: [{ name: 'MOBA', count: 100 }],
    });
    const p = profile({ Action: 1 }, { MOBA: 1 });
    expect(genreCompatibility(m, [p])).toBeCloseTo(1, 3);
  });

  it('uses only the top 10 tags by count', () => {
    const tags = Array.from({ length: 11 }, (_, i) => ({ name: `Tag${i}`, count: 100 - i }));
    const m = meta(1, { tags });
    const p = profile({}, { Tag10: 1.0 });
    expect(genreCompatibility(m, [p])).toBe(0);
  });
});

describe('rawPlaytimeScore', () => {
  it('sums log2(1 + hours) across members who own the game', () => {
    const members: MemberLibrary[] = [
      { steamId: 'A', games: [{ appId: 1, playtimeForever: 6000, playtime2Weeks: 0 }] }, // 100 hrs → log2(101) ≈ 6.658
      { steamId: 'B', games: [{ appId: 1, playtimeForever: 6000, playtime2Weeks: 0 }] },
      { steamId: 'C', games: [] }, // doesn't own
    ];
    expect(rawPlaytimeScore(1, members)).toBeCloseTo(2 * Math.log2(101), 3);
  });

  it('returns 0 when no member owns the game', () => {
    const members: MemberLibrary[] = [
      { steamId: 'A', games: [] },
      { steamId: 'B', games: [{ appId: 999, playtimeForever: 600, playtime2Weeks: 0 }] },
    ];
    expect(rawPlaytimeScore(1, members)).toBe(0);
  });
});

describe('collectivePlaytimeSignal', () => {
  it('returns 0 when no users played the game', () => {
    const members: MemberLibrary[] = [
      { steamId: 'A', games: [] },
      { steamId: 'B', games: [] },
    ];
    expect(collectivePlaytimeSignal(1, members, 10)).toBe(0);
  });

  it('returns rawScore / poolMax', () => {
    const members: MemberLibrary[] = [
      { steamId: 'A', games: [{ appId: 1, playtimeForever: 6000, playtime2Weeks: 0 }] },
      { steamId: 'B', games: [{ appId: 1, playtimeForever: 6000, playtime2Weeks: 0 }] },
    ];
    expect(collectivePlaytimeSignal(1, members, 13.32)).toBeCloseTo(1, 2);
  });
});

describe('recencyBonus', () => {
  it('max across members, divided by 2.0', () => {
    const members: MemberLibrary[] = [
      { steamId: 'A', games: [{ appId: 1, playtimeForever: 100, playtime2Weeks: 0 }] },
      { steamId: 'B', games: [{ appId: 1, playtimeForever: 100, playtime2Weeks: 10 }] },
    ];
    expect(recencyBonus(1, members)).toBeCloseTo(1.0, 3);
  });

  it('handles member with game not in library', () => {
    const members: MemberLibrary[] = [
      { steamId: 'A', games: [{ appId: 1, playtimeForever: 0, playtime2Weeks: 0 }] },
      { steamId: 'B', games: [] },
    ];
    expect(recencyBonus(1, members)).toBeCloseTo(0.025, 3);
  });
});

describe('engagementBalance', () => {
  it('returns 1 when no member has playtime (unplayed → no dominance possible)', () => {
    const members: MemberLibrary[] = [
      { steamId: 'A', games: [{ appId: 1, playtimeForever: 0, playtime2Weeks: 0 }] },
      { steamId: 'B', games: [{ appId: 1, playtimeForever: 0, playtime2Weeks: 0 }] },
    ];
    expect(engagementBalance(1, members)).toBe(1);
  });

  it('returns 1 when all members have equal playtime', () => {
    const members: MemberLibrary[] = [
      { steamId: 'A', games: [{ appId: 1, playtimeForever: 600, playtime2Weeks: 0 }] },
      { steamId: 'B', games: [{ appId: 1, playtimeForever: 600, playtime2Weeks: 0 }] },
    ];
    expect(engagementBalance(1, members)).toBeCloseTo(1, 3);
  });

  it('penalises lopsided distributions', () => {
    const members: MemberLibrary[] = [
      { steamId: 'A', games: [{ appId: 1, playtimeForever: 10000, playtime2Weeks: 0 }] },
      { steamId: 'B', games: [{ appId: 1, playtimeForever: 0, playtime2Weeks: 0 }] },
    ];
    expect(engagementBalance(1, members)).toBeCloseTo(0, 3);
  });
});

describe('noveltyFactor', () => {
  it('returns 1 when no member has any playtime anywhere (edge case)', () => {
    const members: MemberLibrary[] = [
      { steamId: 'A', games: [{ appId: 1, playtimeForever: 0, playtime2Weeks: 0 }] },
    ];
    expect(noveltyFactor(1, members)).toBe(1);
  });

  it('returns close to 1 when game is a tiny fraction of each user total', () => {
    const members: MemberLibrary[] = [
      {
        steamId: 'A',
        games: [
          { appId: 1, playtimeForever: 60, playtime2Weeks: 0 },
          { appId: 2, playtimeForever: 59400, playtime2Weeks: 0 },
        ],
      },
    ];
    expect(noveltyFactor(1, members)).toBeGreaterThan(0.99);
  });

  it('returns 0 when game is everyone\'s entire library', () => {
    const members: MemberLibrary[] = [
      { steamId: 'A', games: [{ appId: 1, playtimeForever: 6000, playtime2Weeks: 0 }] },
      { steamId: 'B', games: [{ appId: 1, playtimeForever: 6000, playtime2Weeks: 0 }] },
    ];
    expect(noveltyFactor(1, members)).toBeCloseTo(0, 3);
  });
});

describe('qualityFloor', () => {
  it('uses metacritic/100 when available', () => {
    expect(qualityFloor(meta(1, { metacriticScore: 90 }))).toBeCloseTo(0.9, 3);
    expect(qualityFloor(meta(1, { metacriticScore: 50 }))).toBeCloseTo(0.5, 3);
  });

  it('uses 0.7 default when metacritic is null', () => {
    expect(qualityFloor(meta(1, { metacriticScore: null }))).toBe(0.7);
  });

  it('clamps metacritic >100 (defensive)', () => {
    expect(qualityFloor(meta(1, { metacriticScore: 150 }))).toBe(1);
  });
});

describe('scoreCandidates', () => {
  it('returns empty array when candidates is empty', () => {
    const result = scoreCandidates([], [], new Map(), new Map());
    expect(result).toEqual([]);
  });

  it('returns ranked list sorted by matchPercent desc', () => {
    const candidates: Candidate[] = [{ appId: 1 }, { appId: 2 }];
    const members: MemberLibrary[] = [
      {
        steamId: 'A',
        games: [
          { appId: 1, playtimeForever: 6000, playtime2Weeks: 10 },
          { appId: 2, playtimeForever: 60, playtime2Weeks: 0 },
        ],
      },
    ];
    const profiles = new Map([['A', profile({ Action: 1 })]]);
    const metadataByAppId = new Map<number, GameMetadataLite>([
      [1, meta(1, {
        genres: [{ id: '1', description: 'Action' }],
        categories: [{ id: 9, description: 'Co-op' }],
        metacriticScore: 90,
      })],
      [2, meta(2, {
        genres: [{ id: '99', description: 'Puzzle' }],
        categories: [{ id: 9, description: 'Co-op' }],
        metacriticScore: 40,
      })],
    ]);
    const result = scoreCandidates(candidates, members, profiles, metadataByAppId);
    expect(result.length).toBe(2);
    expect(result[0].appId).toBe(1);
    expect(result[0].matchPercent).toBeGreaterThan(result[1].matchPercent);
  });

  it('includes full breakdown per scored game', () => {
    const candidates: Candidate[] = [{ appId: 1 }];
    const members: MemberLibrary[] = [
      { steamId: 'A', games: [{ appId: 1, playtimeForever: 600, playtime2Weeks: 0 }] },
    ];
    const profiles = new Map([['A', profile({ Action: 1 })]]);
    const metadataByAppId = new Map<number, GameMetadataLite>([
      [1, meta(1, {
        genres: [{ id: '1', description: 'Action' }],
        categories: [{ id: 1, description: 'Multi-player' }],
        metacriticScore: 80,
      })],
    ]);
    const result = scoreCandidates(candidates, members, profiles, metadataByAppId);
    expect(result[0].breakdown.genreCompatibility).toBeGreaterThan(0);
    expect(result[0].breakdown.qualityFloor).toBe(0.8);
    expect(result[0].breakdown.collectivePlaytime).toBe(1);
    expect(result[0].matchPercent).toBeGreaterThan(0);
    expect(result[0].matchPercent).toBeLessThanOrEqual(100);
  });

  it('uses custom weights when provided', () => {
    const candidates: Candidate[] = [{ appId: 1 }];
    const members: MemberLibrary[] = [
      { steamId: 'A', games: [{ appId: 1, playtimeForever: 600, playtime2Weeks: 0 }] },
    ];
    const profiles = new Map([['A', profile({ Action: 1 })]]);
    const metadataByAppId = new Map<number, GameMetadataLite>([
      [1, meta(1, {
        genres: [{ id: '1', description: 'Action' }],
        categories: [{ id: 1, description: 'Multi-player' }],
        metacriticScore: 0,
      })],
    ]);
    const result = scoreCandidates(candidates, members, profiles, metadataByAppId, {
      genreCompatibility: 0,
      collectivePlaytime: 0,
      recencyBonus: 0,
      engagementBalance: 0,
      noveltyFactor: 0,
      qualityFloor: 1,
    });
    expect(result[0].matchPercent).toBe(0);
  });

  it('silently skips candidates with no metadata in the index', () => {
    const candidates: Candidate[] = [{ appId: 1 }, { appId: 2 }];
    const members: MemberLibrary[] = [
      {
        steamId: 'A',
        games: [
          { appId: 1, playtimeForever: 600, playtime2Weeks: 0 },
          { appId: 2, playtimeForever: 600, playtime2Weeks: 0 },
        ],
      },
    ];
    const profiles = new Map([['A', profile({ Action: 1 })]]);
    // Only appId 1 has metadata; appId 2 is in candidates but missing from the index.
    const metadataByAppId = new Map<number, GameMetadataLite>([
      [1, meta(1, {
        genres: [{ id: '1', description: 'Action' }],
        categories: [{ id: 1, description: 'Multi-player' }],
        metacriticScore: 80,
      })],
    ]);
    const result = scoreCandidates(candidates, members, profiles, metadataByAppId);
    expect(result.length).toBe(1);
    expect(result[0].appId).toBe(1);
  });

  it('ranks an unplayed great-fit Metacritic-95 candidate at ≥70% match', () => {
    // Regression test for Session 11 scoring rebalance: an unplayed game that
    // perfectly matches the squad's genre + tag affinity and has a 95 metacritic
    // should score competitively with already-played favourites (not be buried
    // by playtime-dependent components).
    const candidates: Candidate[] = [{ appId: 1 }];
    const members: MemberLibrary[] = [
      {
        steamId: 'A',
        games: [
          { appId: 1, playtimeForever: 0, playtime2Weeks: 0 }, // owned, never played
          { appId: 99, playtimeForever: 6000, playtime2Weeks: 0 }, // some library baseline
        ],
      },
      {
        steamId: 'B',
        games: [
          { appId: 1, playtimeForever: 0, playtime2Weeks: 0 },
          { appId: 99, playtimeForever: 6000, playtime2Weeks: 0 },
        ],
      },
    ];
    const profiles = new Map([
      ['A', profile({ Action: 1 }, { MOBA: 1 })],
      ['B', profile({ Action: 1 }, { MOBA: 1 })],
    ]);
    const metadataByAppId = new Map<number, GameMetadataLite>([
      [1, meta(1, {
        genres: [{ id: '1', description: 'Action' }],
        categories: [{ id: 1, description: 'Multi-player' }],
        tags: [{ name: 'MOBA', count: 5000 }],
        metacriticScore: 95,
      })],
    ]);
    const result = scoreCandidates(candidates, members, profiles, metadataByAppId);
    expect(result).toHaveLength(1);
    expect(result[0].matchPercent).toBeGreaterThanOrEqual(70);
  });
});
