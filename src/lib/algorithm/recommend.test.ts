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

  it('returns an empty discovery list when no discoveryMetadata is provided', () => {
    const result = buildRecommendation({
      members: [],
      currentUserSteamId: '76561198000000001',
      metadataByAppId: new Map(),
    });
    expect(result.discovery).toEqual([]);
  });

  it('returns an empty discovery list when intersection is plentiful', () => {
    // Build a synthetic squad with 10+ multiplayer games in common.
    const owned: MemberLibraryEntry[] = [];
    const meta = new Map<number, GameMetadataFull>();
    for (let appId = 1; appId <= 12; appId++) {
      owned.push({ appId, playtimeForever: 60, playtime2Weeks: 0 });
      meta.set(appId, {
        appId,
        name: `Game ${appId}`,
        headerImageUrl: null,
        isFree: false,
        genres: [{ id: '1', description: 'Action' }],
        categories: [{ id: 1, description: 'Multi-player' }],
        tags: [],
        metacriticScore: 80,
      });
    }
    const result = buildRecommendation({
      members: [
        {
          steamId: '76561198000000001',
          displayName: 'A',
          avatarUrl: null,
          library: owned,
          libraryAccessible: true,
        },
        {
          steamId: '76561198000000002',
          displayName: 'B',
          avatarUrl: null,
          library: owned,
          libraryAccessible: true,
        },
      ],
      currentUserSteamId: '76561198000000001',
      metadataByAppId: meta,
      discoveryMetadata: new Map([
        [
          999,
          {
            appId: 999,
            name: 'Discovery Game',
            headerImageUrl: null,
            isFree: false,
            genres: [{ id: '1', description: 'Action' }],
            categories: [{ id: 1, description: 'Multi-player' }],
            tags: [],
            metacriticScore: 90,
          },
        ],
      ]),
    });
    // Intersection has 12 multiplayer games — above threshold.
    expect(result.discovery).toEqual([]);
  });

  it('populates discovery when intersection is thin', () => {
    const owned: MemberLibraryEntry[] = [
      { appId: 1, playtimeForever: 600, playtime2Weeks: 0 },
    ];
    const ownedMeta = new Map<number, GameMetadataFull>([
      [
        1,
        {
          appId: 1,
          name: 'The Only Game',
          headerImageUrl: null,
          isFree: false,
          genres: [{ id: '1', description: 'Action' }],
          categories: [{ id: 1, description: 'Multi-player' }],
          tags: [{ name: 'FPS', count: 100 }],
          metacriticScore: 70,
        },
      ],
    ]);
    const discoveryMeta = new Map<number, GameMetadataFull>([
      [
        500,
        {
          appId: 500,
          name: 'A Great Discovery',
          headerImageUrl: 'https://example.com/header.jpg',
          isFree: false,
          genres: [{ id: '1', description: 'Action' }],
          categories: [{ id: 1, description: 'Multi-player' }],
          tags: [{ name: 'FPS', count: 200 }],
          metacriticScore: 92,
        },
      ],
      // appId 1 must NOT appear in discovery (already owned).
      [
        1,
        ownedMeta.get(1)!,
      ],
    ]);

    const result = buildRecommendation({
      members: [
        {
          steamId: '76561198000000001',
          displayName: 'A',
          avatarUrl: null,
          library: owned,
          libraryAccessible: true,
        },
        {
          steamId: '76561198000000002',
          displayName: 'B',
          avatarUrl: null,
          library: owned,
          libraryAccessible: true,
        },
      ],
      currentUserSteamId: '76561198000000001',
      metadataByAppId: ownedMeta,
      discoveryMetadata: discoveryMeta,
    });

    expect(result.discovery).toHaveLength(1);
    expect(result.discovery[0].appId).toBe(500);
    expect(result.discovery[0].name).toBe('A Great Discovery');
    expect(result.discovery[0].matchPercent).toBeGreaterThan(0);
    expect(result.discovery[0].breakdown.genreTagFit).toBeGreaterThan(0);
    expect(result.discovery[0].breakdown.qualityFloor).toBeCloseTo(0.92);
  });

  it('returns empty discovery when no member library is accessible', () => {
    const result = buildRecommendation({
      members: [
        {
          steamId: '76561198000000001',
          displayName: 'A',
          avatarUrl: null,
          library: [],
          libraryAccessible: false,
        },
        {
          steamId: '76561198000000002',
          displayName: 'B',
          avatarUrl: null,
          library: [],
          libraryAccessible: false,
        },
      ],
      currentUserSteamId: '76561198000000001',
      metadataByAppId: new Map(),
      discoveryMetadata: new Map([
        [
          500,
          {
            appId: 500,
            name: 'Some Multiplayer Game',
            headerImageUrl: null,
            isFree: false,
            genres: [{ id: '1', description: 'Action' }],
            categories: [{ id: 1, description: 'Multi-player' }],
            tags: [],
            metacriticScore: 90,
          },
        ],
      ]),
    });
    expect(result.discovery).toEqual([]);
  });
});
