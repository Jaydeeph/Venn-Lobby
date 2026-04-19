import type { StoreAppData, StoreAppDetailsResponse } from '@/types/steam';
import { steamStoreLimiter } from './rate-limiter';

const STORE_BASE = 'https://store.steampowered.com/api/appdetails';
const FILTERS = 'basic,categories,genres,release_date,metacritic';

export type StoreApiErrorCode = 'NETWORK_ERROR' | 'RATE_LIMITED' | 'HTTP_ERROR' | 'PARSE_ERROR';

export class StoreApiError extends Error {
  readonly code: StoreApiErrorCode;
  readonly status?: number;
  constructor(message: string, code: StoreApiErrorCode, status?: number) {
    super(message);
    this.name = 'StoreApiError';
    this.code = code;
    this.status = status;
  }
}

export async function fetchStoreAppDetails(appId: number): Promise<StoreAppData | null> {
  await steamStoreLimiter.take();

  const url = `${STORE_BASE}?appids=${appId}&filters=${FILTERS}`;

  let res: Response;
  try {
    res = await fetch(url, { cache: 'no-store' });
  } catch {
    throw new StoreApiError('Store API network error', 'NETWORK_ERROR');
  }

  if (res.status === 429) {
    throw new StoreApiError('Store API rate limit hit', 'RATE_LIMITED', 429);
  }
  if (!res.ok) {
    throw new StoreApiError(`Store API error ${res.status}`, 'HTTP_ERROR', res.status);
  }

  let body: StoreAppDetailsResponse;
  try {
    body = (await res.json()) as StoreAppDetailsResponse;
  } catch {
    throw new StoreApiError('Store API returned non-JSON', 'PARSE_ERROR');
  }

  const entry = body[String(appId)];
  if (!entry || !entry.success || !entry.data) return null;
  return entry.data;
}

export function isStoreApiError(err: unknown): err is StoreApiError {
  return err instanceof StoreApiError;
}
