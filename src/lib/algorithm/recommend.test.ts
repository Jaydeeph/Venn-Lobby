import { describe, it, expect } from 'vitest';
import { buildRecommendation } from './recommend';
import type { GameMetadataFull, MemberLibraryEntry } from './types';

function fullMeta(
  appId: number,
  opts: Partial<GameMetadataFull> = {},
): GameMetadataFull {
  return {
    appId,
    name: opts.name ?? `Game ${appId}`,
    headerImageUrl: opts.headerImageUrl ?? `https://cdn.example/${appId}.jpg`,
    isFree: opts.isFree ?? false,
    genres: opts.genres ?? [],
    categories: opts.categories ?? [],
    tags: opts.tags ?? [],
    metacriticScore: opts.metacriticScore ?? null,
  };
}

function mdMap(entries: GameMetadataFull[]): Map<number, GameMetadataFull> {
  return new Map(entries.map((e) => [e.appId, e]));
}

function lib(entries: Array<[number, number, number]>): MemberLibraryEntry[] {
  return entries.map(([appId, pf, p2w]) => ({
    appId,
    playtimeForever: pf,
    playtime2Weeks: p2w,
  }));
}

describe('buildRecommendation', () => {
  it('returns empty recommendations and near-misses for a single-member squad (no intersection possible)', () => {
    const result = buildRecommendation({
      members: [
        {
          steamId: 'A',
          displayName: 'Alice',
          avatarUrl: null,
          library: lib([[570, 6000, 0]]),
          libraryAccessible: true,
        },
      ],
      currentUserSteamId: 'A',
      metadataByAppId: mdMap([]),
    });
    expect(result.recommendations).toEqual([]);
    expect(result.nearMisses).toEqual([]);
    expect(result.members).toHaveLength(1);
    expect(result.members[0].isYou).toBe(true);
    expect(result.members[0].gameCount).toBe(1);
  });

  it('marks libraryAccessible=false and gameCount=0 for a member whose library is empty', () => {
    const result = buildRecommendation({
      members: [
        {
          steamId: 'A',
          displayName: 'Alice',
          avatarUrl: null,
          library: lib([[570, 6000, 0]]),
          libraryAccessible: true,
        },
        {
          steamId: 'B',
          displayName: 'Bob',
          avatarUrl: null,
          library: [],
          libraryAccessible: false,
        },
      ],
      currentUserSteamId: 'A',
      metadataByAppId: mdMap([]),
    });
    const bob = result.members.find((m) => m.steamId === 'B');
    expect(bob?.libraryAccessible).toBe(false);
    expect(bob?.gameCount).toBe(0);
    expect(result.warnings.some((w) => w.includes('Bob'))).toBe(true);
  });

  it('produces ranked recommendations for a valid squad with shared multiplayer games', () => {
    const members = [
      {
        steamId: 'A',
        displayName: 'Alice',
        avatarUrl: null,
        library: lib([
          [570, 6000, 10],
          [620, 600, 0],
        ]),
        libraryAccessible: true,
      },
      {
        steamId: 'B',
        displayName: 'Bob',
        avatarUrl: null,
        library: lib([
          [570, 6000, 10],
          [620, 600, 0],
        ]),
        libraryAccessible: true,
      },
    ];
    const metadata = mdMap([
      fullMeta(570, {
        name: 'Dota 2',
        isFree: true,
        genres: [{ id: '1', description: 'Action' }],
        categories: [{ id: 9, description: 'Co-op' }],
        metacriticScore: 90,
      }),
      fullMeta(620, {
        name: 'Portal 2',
        isFree: false,
        genres: [{ id: '25', description: 'Adventure' }],
        categories: [{ id: 9, description: 'Co-op' }],
        metacriticScore: 95,
      }),
    ]);
    const result = buildRecommendation({
      members,
      currentUserSteamId: 'A',
      metadataByAppId: metadata,
    });

    expect(result.recommendations).toHaveLength(2);
    for (const r of result.recommendations) {
      expect(typeof r.appId).toBe('number');
      expect(typeof r.name).toBe('string');
      expect(typeof r.matchPercent).toBe('number');
      expect(r.matchPercent).toBeGreaterThanOrEqual(0);
      expect(r.matchPercent).toBeLessThanOrEqual(100);
      expect(r.breakdown).toBeDefined();
      expect(typeof r.why).toBe('string');
      expect(r.why.endsWith('.')).toBe(true);
      expect(r.categories).toEqual([{ id: 9, description: 'Co-op' }]);
    }
    expect(result.recommendations[0].matchPercent).toBeGreaterThanOrEqual(
      result.recommendations[1].matchPercent,
    );
  });

  it('caps recommendations at topN (default 10)', () => {
    const appIds = Array.from({ length: 12 }, (_, i) => 1000 + i);
    const members = [
      {
        steamId: 'A',
        displayName: 'A',
        avatarUrl: null,
        library: lib(appIds.map((id) => [id, 600, 0] as [number, number, number])),
        libraryAccessible: true,
      },
      {
        steamId: 'B',
        displayName: 'B',
        avatarUrl: null,
        library: lib(appIds.map((id) => [id, 600, 0] as [number, number, number])),
        libraryAccessible: true,
      },
    ];
    const metadata = mdMap(
      appIds.map((id) =>
        fullMeta(id, {
          genres: [{ id: '1', description: 'Action' }],
          categories: [{ id: 1, description: 'Multi-player' }],
          metacriticScore: 80,
        }),
      ),
    );
    const result = buildRecommendation({
      members,
      currentUserSteamId: 'A',
      metadataByAppId: metadata,
    });
    expect(result.recommendations).toHaveLength(10);
  });

  it('honours custom topN', () => {
    const appIds = [1, 2, 3, 4, 5];
    const members = [
      {
        steamId: 'A',
        displayName: 'A',
        avatarUrl: null,
        library: lib(appIds.map((id) => [id, 600, 0] as [number, number, number])),
        libraryAccessible: true,
      },
      {
        steamId: 'B',
        displayName: 'B',
        avatarUrl: null,
        library: lib(appIds.map((id) => [id, 600, 0] as [number, number, number])),
        libraryAccessible: true,
      },
    ];
    const metadata = mdMap(
      appIds.map((id) =>
        fullMeta(id, {
          categories: [{ id: 1, description: 'Multi-player' }],
        }),
      ),
    );
    const result = buildRecommendation({
      members,
      currentUserSteamId: 'A',
      metadataByAppId: metadata,
      topN: 3,
    });
    expect(result.recommendations).toHaveLength(3);
  });

  it('returns near-misses with missingDisplayNames parallel to missingSteamIds', () => {
    const members = [
      {
        steamId: 'A',
        displayName: 'Alice',
        avatarUrl: null,
        library: lib([[100, 600, 0]]),
        libraryAccessible: true,
      },
      // B's library is marked accessible (we could read from Steam) but they
      // don't own appId 100 — produces a near-miss for B.
      {
        steamId: 'B',
        displayName: 'Bob',
        avatarUrl: null,
        library: [],
        libraryAccessible: true,
      },
    ];
    const metadata = mdMap([fullMeta(100, { name: 'Portal' })]);
    const result = buildRecommendation({
      members,
      currentUserSteamId: 'A',
      metadataByAppId: metadata,
    });
    expect(result.nearMisses).toHaveLength(1);
    expect(result.nearMisses[0].appId).toBe(100);
    expect(result.nearMisses[0].name).toBe('Portal');
    expect(result.nearMisses[0].missingSteamIds).toEqual(['B']);
    expect(result.nearMisses[0].missingDisplayNames).toEqual(['Bob']);
  });

  it('falls back to steamId when a missing member has no displayName', () => {
    const members = [
      {
        steamId: 'A',
        displayName: 'Alice',
        avatarUrl: null,
        library: lib([[100, 600, 0]]),
        libraryAccessible: true,
      },
      {
        steamId: 'B',
        displayName: null,
        avatarUrl: null,
        library: [],
        libraryAccessible: true,
      },
    ];
    const result = buildRecommendation({
      members,
      currentUserSteamId: 'A',
      metadataByAppId: mdMap([fullMeta(100)]),
    });
    expect(result.nearMisses[0].missingDisplayNames).toEqual(['B']);
  });

  it('skips candidates for which no metadata is in the index', () => {
    const members = [
      {
        steamId: 'A',
        displayName: 'A',
        avatarUrl: null,
        library: lib([[1, 600, 0], [2, 600, 0]]),
        libraryAccessible: true,
      },
      {
        steamId: 'B',
        displayName: 'B',
        avatarUrl: null,
        library: lib([[1, 600, 0], [2, 600, 0]]),
        libraryAccessible: true,
      },
    ];
    const metadata = mdMap([
      fullMeta(1, { categories: [{ id: 1, description: 'Multi-player' }] }),
    ]);
    const result = buildRecommendation({
      members,
      currentUserSteamId: 'A',
      metadataByAppId: metadata,
    });
    expect(result.recommendations.map((r) => r.appId)).toEqual([1]);
  });
});
