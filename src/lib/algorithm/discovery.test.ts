import { describe, it, expect } from 'vitest';
import { selectDiscoveryCandidates } from './discovery';
import type { GameMetadataLite } from './types';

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
