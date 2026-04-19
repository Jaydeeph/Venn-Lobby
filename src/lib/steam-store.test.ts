import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Mock the limiter so tests don't need real timers.
vi.mock('./rate-limiter', () => ({
  steamStoreLimiter: { take: vi.fn(async () => undefined) },
}));

import { fetchStoreAppDetails, StoreApiError } from './steam-store';
import { steamStoreLimiter } from './rate-limiter';

describe('fetchStoreAppDetails', () => {
  const originalFetch = globalThis.fetch;
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('returns parsed data for a successful lookup', async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          '570': {
            success: true,
            data: {
              type: 'game',
              name: 'Dota 2',
              steam_appid: 570,
              is_free: true,
              header_image: 'https://cdn.akamai.steamstatic.com/steam/apps/570/header.jpg',
              genres: [{ id: '1', description: 'Action' }],
              categories: [{ id: 1, description: 'Multi-player' }],
              release_date: { coming_soon: false, date: '9 Jul, 2013' },
            },
          },
        }),
        { status: 200 },
      ),
    );

    const result = await fetchStoreAppDetails(570);
    expect(result?.name).toBe('Dota 2');
    expect(result?.is_free).toBe(true);
    expect(result?.genres).toEqual([{ id: '1', description: 'Action' }]);
    expect(steamStoreLimiter.take).toHaveBeenCalledOnce();
  });

  it('returns null when Steam reports success:false (region-locked / removed)', async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ '999999': { success: false } }), { status: 200 }),
    );
    const result = await fetchStoreAppDetails(999999);
    expect(result).toBeNull();
  });

  it('returns null when the appid key is missing from the response', async () => {
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify({}), { status: 200 }));
    const result = await fetchStoreAppDetails(1);
    expect(result).toBeNull();
  });

  it('throws StoreApiError with code NETWORK_ERROR on fetch rejection', async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new TypeError('ECONNRESET');
    });
    await expect(fetchStoreAppDetails(570)).rejects.toMatchObject({
      name: 'StoreApiError',
      code: 'NETWORK_ERROR',
    });
  });

  it('throws StoreApiError with code RATE_LIMITED on HTTP 429', async () => {
    globalThis.fetch = vi.fn(async () => new Response('Too Many Requests', { status: 429 }));
    await expect(fetchStoreAppDetails(570)).rejects.toMatchObject({
      name: 'StoreApiError',
      code: 'RATE_LIMITED',
    });
  });

  it('throws StoreApiError with code HTTP_ERROR on other non-2xx', async () => {
    globalThis.fetch = vi.fn(async () => new Response('server broke', { status: 503 }));
    await expect(fetchStoreAppDetails(570)).rejects.toMatchObject({
      name: 'StoreApiError',
      code: 'HTTP_ERROR',
      status: 503,
    });
  });

  it('throws StoreApiError with code PARSE_ERROR on non-JSON 200 body', async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response('<html>Steam is down</html>', { status: 200 }),
    );
    await expect(fetchStoreAppDetails(570)).rejects.toMatchObject({
      name: 'StoreApiError',
      code: 'PARSE_ERROR',
    });
  });

  it('takes a token from the limiter before the HTTP call', async () => {
    const calls: string[] = [];
    (steamStoreLimiter.take as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      calls.push('limiter');
    });
    globalThis.fetch = vi.fn(async () => {
      calls.push('fetch');
      return new Response(JSON.stringify({ '1': { success: false } }), { status: 200 });
    });
    await fetchStoreAppDetails(1);
    expect(calls).toEqual(['limiter', 'fetch']);
  });
});
