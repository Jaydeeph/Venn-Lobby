import type {
  GetFriendListResponse,
  GetOwnedGamesResponse,
  GetPlayerSummariesResponse,
  ResolveVanityUrlResponse,
} from '@/types/steam';

const STEAM_API_BASE = 'https://api.steampowered.com';

export const STEAM_API_KEY_HEADER = 'X-Steam-API-Key';

export type SteamApiErrorCode =
  | 'MISSING_API_KEY'
  | 'INVALID_API_KEY'
  | 'RATE_LIMITED'
  | 'NETWORK_ERROR'
  | 'API_ERROR';

export class SteamApiError extends Error {
  readonly code: SteamApiErrorCode;
  readonly status?: number;

  constructor(message: string, code: SteamApiErrorCode, status?: number) {
    super(message);
    this.name = 'SteamApiError';
    this.code = code;
    this.status = status;
  }
}

export function extractApiKey(request: Request): string {
  const key = request.headers.get(STEAM_API_KEY_HEADER);
  if (!key) throw new SteamApiError('Steam API key required', 'MISSING_API_KEY', 401);
  return key;
}

export async function callSteamApi<T>(
  path: string,
  key: string,
  params: Record<string, string | number | undefined> = {},
): Promise<T> {
  const url = new URL(`${STEAM_API_BASE}${path}`);
  url.searchParams.set('key', key);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined) url.searchParams.set(k, String(v));
  }

  let res: Response;
  try {
    res = await fetch(url.toString(), { cache: 'no-store' });
  } catch {
    throw new SteamApiError('Steam API network error', 'NETWORK_ERROR');
  }

  if (res.status === 401 || res.status === 403) {
    throw new SteamApiError('Invalid Steam API key', 'INVALID_API_KEY', res.status);
  }
  if (res.status === 429) {
    throw new SteamApiError('Steam API rate limit hit', 'RATE_LIMITED', 429);
  }
  if (!res.ok) {
    throw new SteamApiError(`Steam API error ${res.status}`, 'API_ERROR', res.status);
  }

  return (await res.json()) as T;
}

export function getPlayerSummaries(key: string, steamIds: string[]) {
  return callSteamApi<GetPlayerSummariesResponse>(
    '/ISteamUser/GetPlayerSummaries/v2/',
    key,
    { steamids: steamIds.join(',') },
  );
}

export function getOwnedGames(key: string, steamId: string) {
  return callSteamApi<GetOwnedGamesResponse>('/IPlayerService/GetOwnedGames/v1/', key, {
    steamid: steamId,
    include_appinfo: 1,
    include_played_free_games: 1,
  });
}

export function getFriendList(key: string, steamId: string) {
  return callSteamApi<GetFriendListResponse>('/ISteamUser/GetFriendList/v1/', key, {
    steamid: steamId,
    relationship: 'friend',
  });
}

export function resolveVanityUrl(key: string, vanity: string) {
  return callSteamApi<ResolveVanityUrlResponse>(
    '/ISteamUser/ResolveVanityURL/v1/',
    key,
    { vanityurl: vanity },
  );
}

export function isSteamApiError(err: unknown): err is SteamApiError {
  return err instanceof SteamApiError;
}
