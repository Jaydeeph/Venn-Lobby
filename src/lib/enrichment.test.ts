import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { StoreAppData } from '@/types/steam';

const fetchStoreAppDetails = vi.fn<(appId: number) => Promise<StoreAppData | null>>();
const selectMock = vi.fn();
const insertMock = vi.fn();

vi.mock('./steam-store', () => ({
  fetchStoreAppDetails: (id: number) => fetchStoreAppDetails(id),
  StoreApiError: class StoreApiError extends Error {
    code: string;
    constructor(msg: string, code: string) {
      super(msg);
      this.name = 'StoreApiError';
      this.code = code;
    }
  },
  isStoreApiError: (e: unknown) => e instanceof Error && e.name === 'StoreApiError',
}));

vi.mock('./db', () => ({
  db: {
    select: (...args: unknown[]) => selectMock(...args),
    insert: (...args: unknown[]) => insertMock(...args),
  },
}));

vi.mock('./db/schema', () => ({
  gameMetadata: {
    appId: 'gm.appId',
    name: 'gm.name',
    fetchedAt: 'gm.fetchedAt',
    genres: 'gm.genres',
    categories: 'gm.categories',
    headerImageUrl: 'gm.headerImageUrl',
    releaseDate: 'gm.releaseDate',
    metacriticScore: 'gm.metacriticScore',
    isFree: 'gm.isFree',
  },
}));

import { enrichAppIds, STORE_TTL_MS } from './enrichment';

function chainable(rows: unknown[]) {
  const thenable = {
    from: () => thenable,
    where: () => Promise.resolve(rows),
  };
  return thenable;
}

function insertChainable() {
  return {
    values: () => ({ onConflictDoUpdate: vi.fn(async () => undefined) }),
  };
}

describe('enrichAppIds', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-04-19T00:00:00Z'));
  });

  it('returns cached rows from DB without calling Store or upserting', async () => {
    selectMock.mockReturnValueOnce(
      chainable([
        {
          appId: 570,
          fetchedAt: new Date('2026-04-18T00:00:00Z'),
          name: 'Dota 2',
          isFree: true,
          genres: [{ id: '1', description: 'Action' }],
          categories: [{ id: 1, description: 'Multi-player' }],
          headerImageUrl: 'https://cdn.akamai.steamstatic.com/steam/apps/570/header.jpg',
          releaseDate: '9 Jul, 2013',
          metacriticScore: 90,
        },
      ]),
    );
    insertMock.mockImplementation(insertChainable);

    const result = await enrichAppIds([570]);

    expect(fetchStoreAppDetails).not.toHaveBeenCalled();
    expect(insertMock).not.toHaveBeenCalled();
    expect(result.cached).toEqual([570]);
    expect(result.enriched).toEqual([
      expect.objectContaining({
        appId: 570,
        name: 'Dota 2',
        isFree: true,
        categories: [{ id: 1, description: 'Multi-player' }],
      }),
    ]);
    expect(result.failed).toEqual([]);
  });

  it('enriches and upserts stale rows (fetched_at older than TTL)', async () => {
    selectMock.mockReturnValueOnce(
      chainable([{ appId: 570, fetchedAt: new Date(Date.now() - STORE_TTL_MS - 1000) }]),
    );
    fetchStoreAppDetails.mockResolvedValueOnce({
      type: 'game',
      name: 'Dota 2',
      steam_appid: 570,
      is_free: true,
      header_image: 'https://cdn.akamai.steamstatic.com/steam/apps/570/header.jpg',
      genres: [{ id: '1', description: 'Action' }],
      categories: [{ id: 1, description: 'Multi-player' }],
      release_date: { coming_soon: false, date: '9 Jul, 2013' },
    });
    const onConflictDoUpdate = vi.fn(async () => undefined);
    insertMock.mockImplementation(() => ({ values: () => ({ onConflictDoUpdate }) }));

    const result = await enrichAppIds([570]);

    expect(fetchStoreAppDetails).toHaveBeenCalledWith(570);
    expect(onConflictDoUpdate).toHaveBeenCalledOnce();
    expect(result.enriched).toEqual([
      expect.objectContaining({ appId: 570, name: 'Dota 2', isFree: true }),
    ]);
    expect(result.cached).toEqual([]);
    expect(result.failed).toEqual([]);
  });

  it('treats a missing row as stale and enriches it', async () => {
    selectMock.mockReturnValueOnce(chainable([])); // no existing row
    fetchStoreAppDetails.mockResolvedValueOnce({
      type: 'game', name: 'Portal 2', steam_appid: 620, is_free: false,
    });
    const onConflictDoUpdate = vi.fn(async () => undefined);
    insertMock.mockImplementation(() => ({ values: () => ({ onConflictDoUpdate }) }));

    const result = await enrichAppIds([620]);
    expect(fetchStoreAppDetails).toHaveBeenCalledWith(620);
    expect(onConflictDoUpdate).toHaveBeenCalledOnce();
    expect(result.enriched[0].appId).toBe(620);
  });

  it('records failed rows without upserting (retry next time)', async () => {
    const { StoreApiError } = await import('./steam-store');
    selectMock.mockReturnValueOnce(chainable([]));
    fetchStoreAppDetails.mockRejectedValueOnce(new StoreApiError('boom', 'HTTP_ERROR'));
    const onConflictDoUpdate = vi.fn(async () => undefined);
    insertMock.mockImplementation(() => ({ values: () => ({ onConflictDoUpdate }) }));

    const result = await enrichAppIds([999]);
    expect(onConflictDoUpdate).not.toHaveBeenCalled();
    expect(result.failed).toEqual([{ appId: 999, reason: 'HTTP_ERROR' }]);
  });

  it('deduplicates the input list', async () => {
    selectMock.mockReturnValueOnce(
      chainable([
        {
          appId: 570,
          fetchedAt: new Date(),
          name: 'Dota 2',
          isFree: true,
          genres: [],
          categories: [],
          headerImageUrl: null,
          releaseDate: null,
          metacriticScore: null,
        },
      ]),
    );
    await enrichAppIds([570, 570, 570]);
    expect(fetchStoreAppDetails).not.toHaveBeenCalled();
  });
});
