import { NextResponse } from 'next/server';
import { extractApiKey, getPlayerSummaries, isSteamApiError } from '@/lib/steam-api';

const TEST_STEAM_ID = '76561197960287930';

export async function POST(request: Request) {
  let key: string;
  try {
    key = extractApiKey(request);
  } catch {
    return NextResponse.json(
      { error: 'Steam API key required', code: 'MISSING_API_KEY' },
      { status: 401 },
    );
  }

  try {
    const data = await getPlayerSummaries(key, [TEST_STEAM_ID]);
    if (!data.response?.players?.length) {
      return NextResponse.json(
        { error: 'Validation returned no data', code: 'VALIDATION_EMPTY' },
        { status: 502 },
      );
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    if (isSteamApiError(err)) {
      const status =
        err.code === 'INVALID_API_KEY' ? 401 : err.code === 'RATE_LIMITED' ? 429 : 502;
      return NextResponse.json({ error: err.message, code: err.code }, { status });
    }
    return NextResponse.json({ error: 'Unknown error', code: 'UNKNOWN' }, { status: 500 });
  }
}
