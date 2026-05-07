import { describe, it, expect } from 'vitest';
import {
  applySearch,
  applyChips,
  applySort,
  type SpinGame,
  type ChipState,
  type SpinSort,
} from './spin-filters';

function game(overrides: Partial<SpinGame> = {}): SpinGame {
  return {
    appId: 1,
    name: 'Test',
    iconUrl: null,
    playtimeForever: 0,
    playtime2Weeks: 0,
    categories: [],
    isFree: false,
    ...overrides,
  };
}

const NO_CHIPS: ChipState = { recent: false, multiplayer: false, free: false };

describe('applySearch', () => {
  it('returns all games when query is empty', () => {
    const games = [game({ appId: 1, name: 'Portal 2' }), game({ appId: 2, name: 'Dota 2' })];
    expect(applySearch(games, '').map((g) => g.appId)).toEqual([1, 2]);
  });

  it('matches case-insensitively', () => {
    const games = [game({ appId: 1, name: 'Portal 2' }), game({ appId: 2, name: 'Dota 2' })];
    expect(applySearch(games, 'PORTAL').map((g) => g.appId)).toEqual([1]);
  });

  it('does substring match', () => {
    const games = [game({ appId: 1, name: 'Half-Life 2' }), game({ appId: 2, name: 'Portal 2' })];
    expect(applySearch(games, 'lf-l').map((g) => g.appId)).toEqual([1]);
  });

  it('trims whitespace before checking emptiness', () => {
    const games = [game({ appId: 1, name: 'Portal' })];
    expect(applySearch(games, '   ').map((g) => g.appId)).toEqual([1]);
  });

  it('treats null name as no match', () => {
    const games = [game({ appId: 1, name: null }), game({ appId: 2, name: 'Portal' })];
    expect(applySearch(games, 'porta').map((g) => g.appId)).toEqual([2]);
  });

  it('does not mutate the input', () => {
    const games = [game({ appId: 1, name: 'A' }), game({ appId: 2, name: 'B' })];
    const original = [...games];
    applySearch(games, 'a');
    expect(games).toEqual(original);
  });
});

describe('applyChips', () => {
  it('returns all games when no chips active', () => {
    const games = [game({ appId: 1 }), game({ appId: 2 })];
    expect(applyChips(games, NO_CHIPS).map((g) => g.appId)).toEqual([1, 2]);
  });

  it('keeps only games with playtime2Weeks > 0 when recent chip is active', () => {
    const games = [
      game({ appId: 1, playtime2Weeks: 0 }),
      game({ appId: 2, playtime2Weeks: 30 }),
      game({ appId: 3, playtime2Weeks: 0 }),
    ];
    const out = applyChips(games, { ...NO_CHIPS, recent: true });
    expect(out.map((g) => g.appId)).toEqual([2]);
  });

  it('keeps only games with a multiplayer category when multiplayer chip is active', () => {
    const games = [
      game({ appId: 1, categories: [{ id: 9, description: 'Co-op' }] }),
      game({ appId: 2, categories: [{ id: 2, description: 'Single-player' }] }),
      game({ appId: 3, categories: [{ id: 36, description: 'PvP' }] }),
      game({ appId: 4, categories: [] }),
      game({ appId: 5, categories: undefined }),
    ];
    const out = applyChips(games, { ...NO_CHIPS, multiplayer: true });
    expect(out.map((g) => g.appId).sort()).toEqual([1, 3]);
  });

  it('keeps only free games when free chip is active', () => {
    const games = [
      game({ appId: 1, isFree: true }),
      game({ appId: 2, isFree: false }),
      game({ appId: 3, isFree: undefined }),
    ];
    const out = applyChips(games, { ...NO_CHIPS, free: true });
    expect(out.map((g) => g.appId)).toEqual([1]);
  });

  it('AND-combines active chips', () => {
    const games = [
      game({ appId: 1, isFree: true, categories: [{ id: 9, description: 'Co-op' }], playtime2Weeks: 30 }),
      game({ appId: 2, isFree: true, categories: [{ id: 9, description: 'Co-op' }], playtime2Weeks: 0 }),
      game({ appId: 3, isFree: false, categories: [{ id: 9, description: 'Co-op' }], playtime2Weeks: 30 }),
    ];
    const out = applyChips(games, { recent: true, multiplayer: true, free: true });
    expect(out.map((g) => g.appId)).toEqual([1]);
  });

  it('does not mutate the input', () => {
    const games = [game({ appId: 1, isFree: true }), game({ appId: 2, isFree: false })];
    const original = [...games];
    applyChips(games, { ...NO_CHIPS, free: true });
    expect(games).toEqual(original);
  });
});

describe('applySort', () => {
  it('sorts by playtimeForever desc for "most-played"', () => {
    const games = [
      game({ appId: 1, name: 'A', playtimeForever: 100 }),
      game({ appId: 2, name: 'B', playtimeForever: 500 }),
      game({ appId: 3, name: 'C', playtimeForever: 0 }),
    ];
    expect(applySort(games, 'most-played').map((g) => g.appId)).toEqual([2, 1, 3]);
  });

  it('breaks "most-played" ties by name asc', () => {
    const games = [
      game({ appId: 1, name: 'Zelda', playtimeForever: 100 }),
      game({ appId: 2, name: 'Apex', playtimeForever: 100 }),
    ];
    expect(applySort(games, 'most-played').map((g) => g.appId)).toEqual([2, 1]);
  });

  it('sorts by playtime2Weeks desc for "recently-played"', () => {
    const games = [
      game({ appId: 1, name: 'A', playtime2Weeks: 30, playtimeForever: 100 }),
      game({ appId: 2, name: 'B', playtime2Weeks: 60, playtimeForever: 50 }),
      game({ appId: 3, name: 'C', playtime2Weeks: 0, playtimeForever: 999 }),
    ];
    expect(applySort(games, 'recently-played').map((g) => g.appId)).toEqual([2, 1, 3]);
  });

  it('breaks "recently-played" ties by playtimeForever desc, then name asc', () => {
    const games = [
      game({ appId: 1, name: 'Zelda', playtime2Weeks: 30, playtimeForever: 100 }),
      game({ appId: 2, name: 'Apex', playtime2Weeks: 30, playtimeForever: 200 }),
      game({ appId: 3, name: 'Mass Effect', playtime2Weeks: 30, playtimeForever: 100 }),
    ];
    expect(applySort(games, 'recently-played').map((g) => g.appId)).toEqual([2, 3, 1]);
  });

  it('sorts alphabetically case-insensitive for "alphabetical"', () => {
    const games = [
      game({ appId: 1, name: 'portal' }),
      game({ appId: 2, name: 'Apex' }),
      game({ appId: 3, name: 'dota' }),
    ];
    expect(applySort(games, 'alphabetical').map((g) => g.appId)).toEqual([2, 3, 1]);
  });

  it('places null names last regardless of sort', () => {
    const games = [
      game({ appId: 1, name: null, playtimeForever: 999, playtime2Weeks: 999 }),
      game({ appId: 2, name: 'A', playtimeForever: 100, playtime2Weeks: 100 }),
    ];
    expect(applySort(games, 'most-played').map((g) => g.appId)).toEqual([2, 1]);
    expect(applySort(games, 'recently-played').map((g) => g.appId)).toEqual([2, 1]);
    expect(applySort(games, 'alphabetical').map((g) => g.appId)).toEqual([2, 1]);
  });

  it('does not mutate the input', () => {
    const games = [
      game({ appId: 1, playtimeForever: 100 }),
      game({ appId: 2, playtimeForever: 200 }),
    ];
    const original = [...games];
    applySort(games, 'most-played');
    expect(games).toEqual(original);
  });

  it('handles empty array', () => {
    expect(applySort([], 'most-played')).toEqual([]);
  });
});
