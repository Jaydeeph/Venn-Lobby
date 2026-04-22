import { describe, it, expect } from 'vitest';
import {
  filterRecommendations,
  sortRecommendations,
  type Recommendation,
} from './squad-filters';

function rec(overrides: Partial<Recommendation> = {}): Recommendation {
  const defaults: Recommendation = {
    appId: 1,
    name: 'Test Game',
    matchPercent: 50,
    categories: [],
    breakdown: {
      genreCompatibility: 0,
      collectivePlaytime: 0,
      recencyBonus: 0,
      engagementBalance: 0,
      noveltyFactor: 0,
      qualityFloor: 0,
    },
  };
  return {
    ...defaults,
    ...overrides,
  };
}

describe('filterRecommendations', () => {
  it('returns all when mode is "all" and unplayedOnly is false', () => {
    const recs = [rec({ appId: 1 }), rec({ appId: 2 })];
    const out = filterRecommendations(recs, { mode: 'all', unplayedOnly: false });
    expect(out.map((r) => r.appId)).toEqual([1, 2]);
  });

  it('keeps only co-op games when mode is "coop"', () => {
    const recs = [
      rec({ appId: 1, categories: [{ id: 9, description: 'Co-op' }] }),
      rec({ appId: 2, categories: [{ id: 36, description: 'Online PvP' }] }),
      rec({ appId: 3, categories: [{ id: 38, description: 'Online Co-op' }] }),
      rec({ appId: 4, categories: [{ id: 1, description: 'Multi-player' }] }),
    ];
    const out = filterRecommendations(recs, { mode: 'coop', unplayedOnly: false });
    expect(out.map((r) => r.appId).sort()).toEqual([1, 3]);
  });

  it('keeps only PvP games when mode is "pvp"', () => {
    const recs = [
      rec({ appId: 1, categories: [{ id: 9, description: 'Co-op' }] }),
      rec({ appId: 2, categories: [{ id: 36, description: 'Online PvP' }] }),
      rec({ appId: 3, categories: [{ id: 49, description: 'PvP' }] }),
    ];
    const out = filterRecommendations(recs, { mode: 'pvp', unplayedOnly: false });
    expect(out.map((r) => r.appId).sort()).toEqual([2, 3]);
  });

  it('keeps only games with zero collective playtime when unplayedOnly is true', () => {
    const recs = [
      rec({ appId: 1, breakdown: { genreCompatibility: 0, collectivePlaytime: 0, recencyBonus: 0, engagementBalance: 0, noveltyFactor: 0, qualityFloor: 0 } }),
      rec({ appId: 2, breakdown: { genreCompatibility: 0, collectivePlaytime: 0.3, recencyBonus: 0, engagementBalance: 0, noveltyFactor: 0, qualityFloor: 0 } }),
      rec({ appId: 3, breakdown: { genreCompatibility: 0, collectivePlaytime: 0, recencyBonus: 0, engagementBalance: 0, noveltyFactor: 0, qualityFloor: 0 } }),
    ];
    const out = filterRecommendations(recs, { mode: 'all', unplayedOnly: true });
    expect(out.map((r) => r.appId).sort()).toEqual([1, 3]);
  });

  it('combines mode and unplayedOnly (AND semantics)', () => {
    const recs = [
      rec({ appId: 1, categories: [{ id: 9, description: 'Co-op' }], breakdown: { genreCompatibility: 0, collectivePlaytime: 0, recencyBonus: 0, engagementBalance: 0, noveltyFactor: 0, qualityFloor: 0 } }),
      rec({ appId: 2, categories: [{ id: 9, description: 'Co-op' }], breakdown: { genreCompatibility: 0, collectivePlaytime: 0.5, recencyBonus: 0, engagementBalance: 0, noveltyFactor: 0, qualityFloor: 0 } }),
      rec({ appId: 3, categories: [{ id: 36, description: 'Online PvP' }], breakdown: { genreCompatibility: 0, collectivePlaytime: 0, recencyBonus: 0, engagementBalance: 0, noveltyFactor: 0, qualityFloor: 0 } }),
    ];
    const out = filterRecommendations(recs, { mode: 'coop', unplayedOnly: true });
    expect(out.map((r) => r.appId)).toEqual([1]);
  });

  it('returns an empty array unchanged', () => {
    const out = filterRecommendations([], { mode: 'all', unplayedOnly: false });
    expect(out).toEqual([]);
  });

  it('does not mutate the input array', () => {
    const recs = [rec({ appId: 1 }), rec({ appId: 2 })];
    const original = [...recs];
    filterRecommendations(recs, { mode: 'coop', unplayedOnly: false });
    expect(recs).toEqual(original);
  });
});

describe('sortRecommendations', () => {
  it('preserves input order for sort="match"', () => {
    const recs = [
      rec({ appId: 1, matchPercent: 60 }),
      rec({ appId: 2, matchPercent: 80 }),
      rec({ appId: 3, matchPercent: 40 }),
    ];
    const out = sortRecommendations(recs, 'match');
    expect(out.map((r) => r.appId)).toEqual([1, 2, 3]);
  });

  it('sorts by noveltyFactor descending for sort="novelty"', () => {
    const recs = [
      rec({ appId: 1, breakdown: { genreCompatibility: 0, collectivePlaytime: 0, recencyBonus: 0, engagementBalance: 0, noveltyFactor: 0.3, qualityFloor: 0 } }),
      rec({ appId: 2, breakdown: { genreCompatibility: 0, collectivePlaytime: 0, recencyBonus: 0, engagementBalance: 0, noveltyFactor: 0.9, qualityFloor: 0 } }),
      rec({ appId: 3, breakdown: { genreCompatibility: 0, collectivePlaytime: 0, recencyBonus: 0, engagementBalance: 0, noveltyFactor: 0.6, qualityFloor: 0 } }),
    ];
    const out = sortRecommendations(recs, 'novelty');
    expect(out.map((r) => r.appId)).toEqual([2, 3, 1]);
  });

  it('sorts by name ascending for sort="alpha"', () => {
    const recs = [
      rec({ appId: 1, name: 'Portal 2' }),
      rec({ appId: 2, name: 'Dota 2' }),
      rec({ appId: 3, name: 'Apex Legends' }),
    ];
    const out = sortRecommendations(recs, 'alpha');
    expect(out.map((r) => r.name)).toEqual(['Apex Legends', 'Dota 2', 'Portal 2']);
  });

  it('places nulls last when sorting alphabetically', () => {
    const recs = [
      rec({ appId: 1, name: 'Portal 2' }),
      rec({ appId: 2, name: null }),
      rec({ appId: 3, name: 'Dota 2' }),
    ];
    const out = sortRecommendations(recs, 'alpha');
    expect(out.map((r) => r.name)).toEqual(['Dota 2', 'Portal 2', null]);
  });

  it('does not mutate the input array', () => {
    const recs = [
      rec({ appId: 1, name: 'B Game' }),
      rec({ appId: 2, name: 'A Game' }),
    ];
    const original = [...recs];
    sortRecommendations(recs, 'alpha');
    expect(recs).toEqual(original);
  });
});
