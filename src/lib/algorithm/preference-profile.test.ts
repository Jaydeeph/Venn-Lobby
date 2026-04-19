import { describe, it, expect } from 'vitest';
import { buildPreferenceProfile } from './preference-profile';
import type { MemberLibraryEntry, GameMetadataLite } from './types';

function mdMap(entries: GameMetadataLite[]): Map<number, GameMetadataLite> {
  return new Map(entries.map((e) => [e.appId, e]));
}

describe('buildPreferenceProfile', () => {
  it('returns all-zero profile for empty library', () => {
    const profile = buildPreferenceProfile([], mdMap([]));
    expect(profile.genreAffinity).toEqual({});
    expect(profile.tagAffinity).toEqual({});
    expect(profile.multiplayerMode).toEqual({ coop: 0, pvp: 0, mmo: 0 });
  });

  it('returns all-zero profile when every library entry has no metadata', () => {
    const profile = buildPreferenceProfile(
      [{ appId: 111, playtimeForever: 600, playtime2Weeks: 0 }],
      mdMap([]),
    );
    expect(profile.genreAffinity).toEqual({});
  });

  it('normalises genreAffinity to sum=1 for a single-genre library', () => {
    const library: MemberLibraryEntry[] = [
      { appId: 1, playtimeForever: 600, playtime2Weeks: 0 },
    ];
    const meta = mdMap([
      {
        appId: 1,
        genres: [{ id: '1', description: 'Action' }],
        categories: [],
        tags: [],
        metacriticScore: null,
      },
    ]);
    const profile = buildPreferenceProfile(library, meta);
    expect(profile.genreAffinity).toEqual({ Action: 1 });
  });

  it('distributes affinity across multiple genres on one game', () => {
    const library: MemberLibraryEntry[] = [
      { appId: 1, playtimeForever: 600, playtime2Weeks: 0 },
    ];
    const meta = mdMap([
      {
        appId: 1,
        genres: [
          { id: '1', description: 'Action' },
          { id: '2', description: 'Strategy' },
        ],
        categories: [],
        tags: [],
        metacriticScore: null,
      },
    ]);
    const profile = buildPreferenceProfile(library, meta);
    expect(profile.genreAffinity.Action).toBeCloseTo(0.5, 5);
    expect(profile.genreAffinity.Strategy).toBeCloseTo(0.5, 5);
  });

  it('weights recently-played games higher than older games', () => {
    const library: MemberLibraryEntry[] = [
      { appId: 1, playtimeForever: 600, playtime2Weeks: 60 },
      { appId: 2, playtimeForever: 600, playtime2Weeks: 0 },
    ];
    const meta = mdMap([
      {
        appId: 1,
        genres: [{ id: '1', description: 'Action' }],
        categories: [],
        tags: [],
        metacriticScore: null,
      },
      {
        appId: 2,
        genres: [{ id: '2', description: 'Strategy' }],
        categories: [],
        tags: [],
        metacriticScore: null,
      },
    ]);
    const profile = buildPreferenceProfile(library, meta);
    expect(profile.genreAffinity.Action).toBeGreaterThan(profile.genreAffinity.Strategy);
    expect(profile.genreAffinity.Action).toBeCloseTo(2 / 3, 3);
    expect(profile.genreAffinity.Strategy).toBeCloseTo(1 / 3, 3);
  });

  it('normalises per-game tag counts so high-vote games do not drown out low-vote games', () => {
    const library: MemberLibraryEntry[] = [
      { appId: 1, playtimeForever: 600, playtime2Weeks: 0 },
      { appId: 2, playtimeForever: 600, playtime2Weeks: 0 },
    ];
    const meta = mdMap([
      {
        appId: 1,
        genres: [],
        categories: [],
        tags: [
          { name: 'MOBA', count: 45000 },
          { name: 'Strategy', count: 42000 },
        ],
        metacriticScore: null,
      },
      {
        appId: 2,
        genres: [],
        categories: [],
        tags: [
          { name: 'Roguelike', count: 300 },
          { name: 'Indie', count: 200 },
        ],
        metacriticScore: null,
      },
    ]);
    const profile = buildPreferenceProfile(library, meta);
    const sum =
      profile.tagAffinity.MOBA +
      profile.tagAffinity.Strategy +
      profile.tagAffinity.Roguelike +
      profile.tagAffinity.Indie;
    expect(sum).toBeCloseTo(1, 5);
    // Per-game: game1 contributes weight × (45k/87k ≈ 0.517) to MOBA
    //           game2 contributes weight × (300/500 = 0.6) to Roguelike
    // Both games have equal outer weight, so the tag ratio reflects only per-game share.
    // MOBA's share of the whole profile = 0.517 / 2
    expect(profile.tagAffinity.MOBA).toBeCloseTo(0.517 / 2, 2);
    expect(profile.tagAffinity.Roguelike).toBeCloseTo(0.6 / 2, 2);
  });

  it('classifies multiplayer modes using Store categories and SteamSpy tags', () => {
    const library: MemberLibraryEntry[] = [
      { appId: 1, playtimeForever: 600, playtime2Weeks: 0 },
      { appId: 2, playtimeForever: 600, playtime2Weeks: 0 },
      { appId: 3, playtimeForever: 600, playtime2Weeks: 0 },
    ];
    const meta = mdMap([
      {
        appId: 1,
        genres: [],
        categories: [{ id: 9, description: 'Co-op' }],
        tags: [],
        metacriticScore: null,
      },
      {
        appId: 2,
        genres: [],
        categories: [{ id: 49, description: 'PvP' }],
        tags: [],
        metacriticScore: null,
      },
      {
        appId: 3,
        genres: [],
        categories: [],
        tags: [{ name: 'Massively Multiplayer', count: 5000 }],
        metacriticScore: null,
      },
    ]);
    const profile = buildPreferenceProfile(library, meta);
    expect(profile.multiplayerMode.coop).toBeCloseTo(1 / 3, 3);
    expect(profile.multiplayerMode.pvp).toBeCloseTo(1 / 3, 3);
    expect(profile.multiplayerMode.mmo).toBeCloseTo(1 / 3, 3);
  });

  it('never-played games contribute nothing (log2(1+0) = 0)', () => {
    const library: MemberLibraryEntry[] = [
      { appId: 1, playtimeForever: 600, playtime2Weeks: 0 },
      { appId: 2, playtimeForever: 0, playtime2Weeks: 0 },
    ];
    const meta = mdMap([
      {
        appId: 1,
        genres: [{ id: '1', description: 'Action' }],
        categories: [],
        tags: [],
        metacriticScore: null,
      },
      {
        appId: 2,
        genres: [{ id: '2', description: 'Strategy' }],
        categories: [],
        tags: [],
        metacriticScore: null,
      },
    ]);
    const profile = buildPreferenceProfile(library, meta);
    // Never-played game: hours = 0, so log2(1+0) = 0, weight = 0 regardless of recency bucket.
    // Strategy contributes nothing; Action takes the full affinity share.
    expect(profile.genreAffinity.Action).toBeCloseTo(1, 5);
    expect(profile.genreAffinity.Strategy ?? 0).toBeCloseTo(0, 5);
  });

  it('skips library entries with no metadata (silently)', () => {
    const library: MemberLibraryEntry[] = [
      { appId: 1, playtimeForever: 600, playtime2Weeks: 0 },
      { appId: 999, playtimeForever: 600, playtime2Weeks: 0 },
    ];
    const meta = mdMap([
      {
        appId: 1,
        genres: [{ id: '1', description: 'Action' }],
        categories: [],
        tags: [],
        metacriticScore: null,
      },
    ]);
    const profile = buildPreferenceProfile(library, meta);
    expect(profile.genreAffinity).toEqual({ Action: 1 });
  });
});
