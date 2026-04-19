import type { SteamSpyAppDetails } from '@/types/steam';
import { steamSpyLimiter } from './rate-limiter';

const STEAMSPY_BASE = 'https://steamspy.com/api.php';

interface SteamSpyRawResponse {
  appid?: number;
  name?: string;
  tags?: Record<string, number> | unknown[];
}

export async function fetchSteamSpyAppDetails(
  appId: number,
): Promise<SteamSpyAppDetails | null> {
  await steamSpyLimiter.take();

  const url = `${STEAMSPY_BASE}?request=appdetails&appid=${appId}`;

  let res: Response;
  try {
    res = await fetch(url, { cache: 'no-store' });
  } catch {
    return null;
  }

  if (!res.ok) return null;

  let body: SteamSpyRawResponse;
  try {
    body = (await res.json()) as SteamSpyRawResponse;
  } catch {
    return null;
  }

  if (typeof body.appid !== 'number' || typeof body.name !== 'string') {
    return null;
  }

  const tags: Record<string, number> =
    body.tags && !Array.isArray(body.tags) && typeof body.tags === 'object'
      ? (body.tags as Record<string, number>)
      : {};

  return {
    appId: body.appid,
    name: body.name,
    tags,
  };
}
