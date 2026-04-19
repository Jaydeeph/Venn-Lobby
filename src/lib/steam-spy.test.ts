import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('./rate-limiter', () => ({
  steamSpyLimiter: { take: vi.fn(async () => undefined) },
}));

import { fetchSteamSpyAppDetails } from './steam-spy';
import { steamSpyLimiter } from './rate-limiter';

describe('fetchSteamSpyAppDetails', () => {
  const originalFetch = globalThis.fetch;
  beforeEach(() => {
    vi.clearAllMocks();
  });
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('returns normalized data for a successful lookup', async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          appid: 570,
          name: 'Dota 2',
          developer: 'Valve',
          tags: { MOBA: 42000, Multiplayer: 41000, 'Free to Play': 45000 },
        }),
        { status: 200 },
      ),
    );

    const result = await fetchSteamSpyAppDetails(570);
    expect(result).toEqual({
      appId: 570,
      name: 'Dota 2',
      tags: { MOBA: 42000, Multiplayer: 41000, 'Free to Play': 45000 },
    });
    expect(steamSpyLimiter.take).toHaveBeenCalledOnce();
  });

  it('normalizes tags:[] (empty array) into tags:{}', async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response(
        JSON.stringify({ appid: 999, name: 'Obscure Game', tags: [] }),
        { status: 200 },
      ),
    );

    const result = await fetchSteamSpyAppDetails(999);
    expect(result).toEqual({ appId: 999, name: 'Obscure Game', tags: {} });
  });

  it('returns null for an empty response body ({})', async () => {
    globalThis.fetch = vi.fn(async () =>
      new Response('{}', { status: 200 }),
    );
    const result = await fetchSteamSpyAppDetails(1);
    expect(result).toBeNull();
  });

  it('returns null on fetch rejection (network error)', async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new TypeError('ECONNRESET');
    });
    const result = await fetchSteamSpyAppDetails(570);
    expect(result).toBeNull();
  });

  it('returns null on HTTP non-2xx', async () => {
    globalThis.fetch = vi.fn(async () => new Response('server broke', { status: 503 }));
    const result = await fetchSteamSpyAppDetails(570);
    expect(result).toBeNull();
  });

  it('returns null on non-JSON body', async () => {
    globalThis.fetch = vi.fn(async () => new Response('<html>down</html>', { status: 200 }));
    const result = await fetchSteamSpyAppDetails(570);
    expect(result).toBeNull();
  });

  it('still takes a token from the limiter on HTTP failure (preserves budget accounting)', async () => {
    globalThis.fetch = vi.fn(async () => new Response('', { status: 500 }));
    await fetchSteamSpyAppDetails(570);
    expect(steamSpyLimiter.take).toHaveBeenCalledOnce();
  });
});
