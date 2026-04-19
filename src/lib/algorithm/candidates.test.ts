import { describe, it, expect } from 'vitest';
import { computeCandidates } from './candidates';
import type { MemberLibrary, GameMetadataLite } from './types';

function lib(steamId: string, appIds: number[], playtimes: number[] = []): MemberLibrary {
  return {
    steamId,
    games: appIds.map((id, i) => ({
      appId: id,
      playtimeForever: playtimes[i] ?? 600,
      playtime2Weeks: 0,
    })),
  };
}

function mdMap(entries: GameMetadataLite[]): Map<number, GameMetadataLite> {
  return new Map(entries.map((e) => [e.appId, e]));
}

describe('computeCandidates', () => {
  it('returns empty candidates and near-misses for a single-member squad', () => {
    const members = [lib('A', [1, 2, 3])];
    const result = computeCandidates(members, mdMap([]));
    expect(result.candidates).toEqual([]);
    expect(result.nearMisses).toEqual([]);
  });

  it('finds games owned by all members', () => {
    const members = [
      lib('A', [1, 2, 3]),
      lib('B', [2, 3, 4]),
      lib('C', [2, 3]),
    ];
    const meta = mdMap([
      { appId: 2, genres: [], categories: [{ id: 1, description: 'Multi-player' }], tags: [], metacriticScore: null },
      { appId: 3, genres: [], categories: [{ id: 9, description: 'Co-op' }], tags: [], metacriticScore: null },
    ]);
    const result = computeCandidates(members, meta);
    expect(result.candidates.map((c) => c.appId).sort()).toEqual([2, 3]);
  });

  it('filters candidates to multiplayer-capable only', () => {
    const members = [lib('A', [1, 2]), lib('B', [1, 2])];
    const meta = mdMap([
      {
        appId: 1,
        genres: [],
        categories: [{ id: 2, description: 'Single-player' }],
        tags: [],
        metacriticScore: null,
      },
      {
        appId: 2,
        genres: [],
        categories: [{ id: 1, description: 'Multi-player' }],
        tags: [],
        metacriticScore: null,
      },
    ]);
    const result = computeCandidates(members, meta);
    expect(result.candidates.map((c) => c.appId)).toEqual([2]);
  });

  it('excludes candidates with no metadata (cannot classify multiplayer)', () => {
    const members = [lib('A', [1]), lib('B', [1])];
    const result = computeCandidates(members, mdMap([]));
    expect(result.candidates).toEqual([]);
  });

  it('finds near-misses: games owned by exactly n-1 members', () => {
    const members = [
      lib('A', [1, 2, 3], [600, 600, 600]),
      lib('B', [1, 3],    [300, 300]),
      lib('C', [1, 2],    [120, 120]),
    ];
    const result = computeCandidates(members, mdMap([]));
    const byAppId = new Map(result.nearMisses.map((nm) => [nm.appId, nm]));
    expect(byAppId.get(2)?.missingSteamIds).toEqual(['B']);
    expect(byAppId.get(3)?.missingSteamIds).toEqual(['C']);
    expect(byAppId.get(1)).toBeUndefined();
  });

  it('ranks near-misses by total playtime across owners, top 3', () => {
    const members = [
      lib('A', [10, 20, 30, 40], [1000, 500, 200, 100]),
      lib('B', [10, 20, 30, 40], [1000, 500, 200, 100]),
      lib('C', [],               []),
    ];
    const result = computeCandidates(members, mdMap([]));
    expect(result.nearMisses.map((nm) => nm.appId)).toEqual([10, 20, 30]);
  });

  it('does NOT filter near-misses by multiplayer category', () => {
    const members = [
      lib('A', [100]),
      lib('B', []),
    ];
    const meta = mdMap([
      { appId: 100, genres: [], categories: [{ id: 2, description: 'Single-player' }], tags: [], metacriticScore: null },
    ]);
    const result = computeCandidates(members, meta);
    expect(result.nearMisses.map((nm) => nm.appId)).toEqual([100]);
  });
});
