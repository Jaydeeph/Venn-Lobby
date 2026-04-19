import { NextResponse } from 'next/server';
import { extractApiKey, isSteamApiError, resolveVanityUrl } from '@/lib/steam-api';

export async function GET(request: Request) {
  try {
    const apiKey = extractApiKey(request);
    const url = new URL(request.url);
    const vanity = url.searchParams.get('vanity')?.trim();
    if (!vanity) {
      return NextResponse.json(
        { error: 'vanity query parameter required', code: 'MISSING_VANITY' },
        { status: 400 },
      );
    }

    const data = await resolveVanityUrl(apiKey, vanity);
    if (data.response.success !== 1 || !data.response.steamid) {
      return NextResponse.json(
        { error: `No Steam profile found for vanity "${vanity}"`, code: 'NOT_FOUND' },
        { status: 404 },
      );
    }
    return NextResponse.json({ steamId: data.response.steamid });
  } catch (err) {
    if (isSteamApiError(err)) {
      const status =
        err.code === 'MISSING_API_KEY' || err.code === 'INVALID_API_KEY'
          ? 401
          : err.code === 'RATE_LIMITED'
            ? 429
            : 502;
      return NextResponse.json({ error: err.message, code: err.code }, { status });
    }
    console.error('Unknown error in /api/steam/resolve-vanity:', err);
    return NextResponse.json({ error: 'Internal server error', code: 'UNKNOWN' }, { status: 500 });
  }
}
