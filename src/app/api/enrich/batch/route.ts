import { NextResponse } from 'next/server';
import { enrichAppIds, enrichTagsForAppIds } from '@/lib/enrichment';

const MAX_APP_IDS = 25;

interface RequestBody {
  appIds?: unknown;
}

export async function POST(request: Request) {
  let body: RequestBody;
  try {
    body = (await request.json()) as RequestBody;
  } catch {
    return NextResponse.json(
      { error: 'Invalid JSON body', code: 'BAD_REQUEST' },
      { status: 400 },
    );
  }

  const incoming = Array.isArray(body.appIds) ? body.appIds : null;
  if (!incoming) {
    return NextResponse.json(
      { error: '`appIds` must be an array', code: 'BAD_REQUEST' },
      { status: 400 },
    );
  }

  const appIds = Array.from(
    new Set(
      incoming.filter(
        (v): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0,
      ),
    ),
  );

  if (appIds.length === 0) {
    return NextResponse.json(
      { error: '`appIds` must contain at least one positive integer', code: 'BAD_REQUEST' },
      { status: 400 },
    );
  }
  if (appIds.length > MAX_APP_IDS) {
    return NextResponse.json(
      { error: `Max ${MAX_APP_IDS} appIds per request`, code: 'TOO_MANY_APP_IDS' },
      { status: 400 },
    );
  }

  // Kick off SteamSpy enrichment in the background — it's rate-limited to
  // 1 req/sec and shouldn't block the response. DB updates happen async.
  enrichTagsForAppIds(appIds).catch((err) => {
    console.error('Background SteamSpy enrichment failed:', err);
  });

  try {
    const result = await enrichAppIds(appIds);
    return NextResponse.json(result);
  } catch (err) {
    console.error('Enrichment error in /api/enrich/batch:', err);
    return NextResponse.json(
      { error: 'Enrichment failed', code: 'UNKNOWN' },
      { status: 500 },
    );
  }
}
