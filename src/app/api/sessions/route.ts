import { NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { squadSessions } from '@/lib/db/schema';
import { isAuthError, requireSession } from '@/lib/auth/dal';
import { computeRecommendation } from '@/lib/recommend-service';
import type { ScoringWeights } from '@/lib/algorithm/types';

const WEIGHT_KEYS = [
  'genreCompatibility',
  'collectivePlaytime',
  'recencyBonus',
  'engagementBalance',
  'noveltyFactor',
  'qualityFloor',
] as const;

function parseWeights(raw: unknown): ScoringWeights | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const out: Partial<ScoringWeights> = {};
  for (const key of WEIGHT_KEYS) {
    const v = obj[key];
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1) {
      return undefined;
    }
    out[key] = v;
  }
  return out as ScoringWeights;
}

const STEAMID64_REGEX = /^7656\d{13}$/;
const MIN_FRIENDS = 1;
const MAX_FRIENDS = 5;

interface RequestBody {
  friendSteamIds?: unknown;
  weights?: unknown;
}

export async function POST(request: Request) {
  try {
    const session = await requireSession();

    let body: RequestBody;
    try {
      body = (await request.json()) as RequestBody;
    } catch {
      return NextResponse.json(
        { error: 'Invalid JSON body', code: 'BAD_REQUEST' },
        { status: 400 },
      );
    }

    const incoming = Array.isArray(body.friendSteamIds) ? body.friendSteamIds : [];
    const friendIds = Array.from(
      new Set(
        incoming
          .filter((v): v is string => typeof v === 'string')
          .map((v) => v.trim())
          .filter((v) => STEAMID64_REGEX.test(v))
          .filter((v) => v !== session.steamId),
      ),
    );

    if (friendIds.length < MIN_FRIENDS) {
      return NextResponse.json(
        { error: `Select at least ${MIN_FRIENDS} friend`, code: 'TOO_FEW_FRIENDS' },
        { status: 400 },
      );
    }
    if (friendIds.length > MAX_FRIENDS) {
      return NextResponse.json(
        { error: `Max ${MAX_FRIENDS} friends`, code: 'TOO_MANY_FRIENDS' },
        { status: 400 },
      );
    }

    const allSteamIds = [session.steamId, ...friendIds];
    const weights = parseWeights(body.weights);
    const result = await computeRecommendation(session.steamId, friendIds, weights);

    const [row] = await db
      .insert(squadSessions)
      .values({
        steamIds: allSteamIds,
        results: result,
      })
      .returning({ id: squadSessions.id });

    if (!row) {
      return NextResponse.json(
        { error: 'Failed to persist session', code: 'UNKNOWN' },
        { status: 500 },
      );
    }

    return NextResponse.json({ sessionId: row.id, result });
  } catch (err) {
    if (isAuthError(err)) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    }
    console.error('Error in /api/sessions:', err);
    return NextResponse.json(
      { error: 'Internal server error', code: 'UNKNOWN' },
      { status: 500 },
    );
  }
}
