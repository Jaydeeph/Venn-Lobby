import { describe, it, expect } from 'vitest';
import { selectDiscoveryCandidates, scoreDiscoveryCandidates } from './discovery';
import type { GameMetadataLite, PreferenceProfile } from './types';

function meta(overrides: Partial<GameMetadataLite> & { appId: number }): GameMetadataLite {
  return {
    appId: overrides.appId,
    genres: overrides.genres ?? [],
    categories: overrides.categories ?? [],
    tags: overrides.tags ?? [],
    metacriticScore: overrides.metacriticScore ?? null,
  };
}

describe('selectDiscoveryCandidates', () => {
  it('returns an empty list when the pool is empty', () => {
    const out = selectDiscoveryCandidates(new Map(), new Set());
    expect(out).toEqual([]);
  });

  it('excludes games owned by anyone in the squad', () => {
    const pool = new Map([
      [1, meta({ appId: 1, categories: [{ id: 1, description: 'Multi-player' }] })],
      [2, meta({ appId: 2, categories: [{ id: 1, description: 'Multi-player' }] })],
      [3, meta({ appId: 3, categories: [{ id: 1, description: 'Multi-player' }] })],
    ]);
    const owned = new Set([2]);
    const out = selectDiscoveryCandidates(pool, owned);
    expect(out.map((g) => g.appId).sort()).toEqual([1, 3]);
  });

  it('excludes games without a multiplayer category', () => {
    const pool = new Map([
      [1, meta({ appId: 1, categories: [{ id: 1, description: 'Multi-player' }] })],
      [2, meta({ appId: 2, categories: [{ id: 2, description: 'Single-player' }] })],
    ]);
    const out = selectDiscoveryCandidates(pool, new Set());
    expect(out.map((g) => g.appId)).toEqual([1]);
  });

  it('treats coop and pvp categories as multiplayer', () => {
    const pool = new Map([
      [1, meta({ appId: 1, categories: [{ id: 9, description: 'Co-op' }] })],
      [2, meta({ appId: 2, categories: [{ id: 36, description: 'Online PvP' }] })],
      [3, meta({ appId: 3, categories: [{ id: 38, description: 'Online Co-op' }] })],
    ]);
    const out = selectDiscoveryCandidates(pool, new Set());
    expect(out.map((g) => g.appId).sort()).toEqual([1, 2, 3]);
  });

  it('returns empty when every multiplayer game is already owned', () => {
    const pool = new Map([
      [1, meta({ appId: 1, categories: [{ id: 1, description: 'Multi-player' }] })],
      [2, meta({ appId: 2, categories: [{ id: 9, description: 'Co-op' }] })],
    ]);
    const out = selectDiscoveryCandidates(pool, new Set([1, 2]));
    expect(out).toEqual([]);
  });
});

function profile(genre: Record<string, number> = {}, tag: Record<string, number> = {}): PreferenceProfile {
  return {
    genreAffinity: genre,
    tagAffinity: tag,
    multiplayerMode: { coop: 0, pvp: 0, mmo: 0 },
  };
}

describe('scoreDiscoveryCandidates', () => {
  it('returns an empty list when given no candidates', () => {
    const out = scoreDiscoveryCandidates([], profile(), undefined);
    expect(out).toEqual([]);
  });

  it('uses DEFAULT_DISCOVERY_WEIGHTS when weights are omitted', () => {
    const candidates = [
      meta({
        appId: 1,
        genres: [{ id: '1', description: 'Action' }],
        tags: [{ name: 'Co-op', count: 100 }],
        metacriticScore: 80,
      }),
    ];
    const p = profile({ Action: 1 }, { 'Co-op': 1 });
    const out = scoreDiscoveryCandidates(candidates, p);
    // genreFit=1, tagFit=1 → genreTagFit = 1.0
    // metacritic 80 → qualityFloor = 0.8
    // total = 0.7 * 1 + 0.3 * 0.8 = 0.94 → matchPercent = 94
    expect(out[0].matchPercent).toBe(94);
    expect(out[0].breakdown.genreTagFit).toBeCloseTo(1);
    expect(out[0].breakdown.qualityFloor).toBeCloseTo(0.8);
  });

  it('defaults qualityFloor to 0.7 when metacriticScore is null', () => {
    const candidates = [
      meta({
        appId: 1,
        genres: [{ id: '1', description: 'Action' }],
        tags: [],
        metacriticScore: null,
      }),
    ];
    const p = profile({ Action: 1 });
    const out = scoreDiscoveryCandidates(candidates, p);
    // genreFit=1, tagFit=0 → genreTagFit = 0.5
    // qualityFloor = 0.7 (default)
    // total = 0.7 * 0.5 + 0.3 * 0.7 = 0.35 + 0.21 = 0.56 → 56
    expect(out[0].matchPercent).toBe(56);
    expect(out[0].breakdown.qualityFloor).toBeCloseTo(0.7);
  });

  it('ranks higher genre/tag fit above quality alone', () => {
    const candidates = [
      meta({
        appId: 1,
        genres: [{ id: '1', description: 'Action' }],
        tags: [{ name: 'Co-op', count: 1 }],
        metacriticScore: 50,
      }),
      meta({
        appId: 2,
        genres: [{ id: '2', description: 'Puzzle' }],
        tags: [],
        metacriticScore: 95,
      }),
    ];
    const p = profile({ Action: 1 }, { 'Co-op': 1 });
    const out = scoreDiscoveryCandidates(candidates, p);
    // appId 1: genreTagFit=1, quality=0.5 → 0.7+0.15=0.85
    // appId 2: genreTagFit=0, quality=0.95 → 0.0+0.285=0.285
    expect(out[0].appId).toBe(1);
    expect(out[1].appId).toBe(2);
  });

  it('considers only top 10 tags by count', () => {
    const tags = [];
    for (let i = 0; i < 15; i++) {
      tags.push({ name: `T${i}`, count: 100 - i });
    }
    const candidates = [
      meta({
        appId: 1,
        genres: [],
        tags,
        metacriticScore: null,
      }),
    ];
    // Profile only matches T11 (rank 12) — should not contribute.
    const p = profile({}, { T11: 1 });
    const out = scoreDiscoveryCandidates(candidates, p);
    // genreFit=0, tagFit=0 (T11 outside top 10) → genreTagFit = 0
    // quality default 0.7 → total = 0.21 → 21
    expect(out[0].matchPercent).toBe(21);
  });

  it('returns scores sorted descending by matchPercent', () => {
    const candidates = [
      meta({ appId: 1, metacriticScore: 50 }),
      meta({ appId: 2, metacriticScore: 90 }),
      meta({ appId: 3, metacriticScore: 70 }),
    ];
    const p = profile();
    const out = scoreDiscoveryCandidates(candidates, p);
    expect(out.map((g) => g.appId)).toEqual([2, 3, 1]);
  });

  it('honours an explicit weights override', () => {
    const candidates = [
      meta({
        appId: 1,
        genres: [{ id: '1', description: 'Action' }],
        tags: [],
        metacriticScore: 100,
      }),
    ];
    const p = profile({ Action: 1 });
    const out = scoreDiscoveryCandidates(candidates, p, {
      genreTagFit: 0,
      qualityFloor: 1,
    });
    // genreTagFit ignored, quality 1.0 → 100
    expect(out[0].matchPercent).toBe(100);
  });
});
