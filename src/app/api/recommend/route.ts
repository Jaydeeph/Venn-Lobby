import { NextResponse } from 'next/server';
import { inArray } from 'drizzle-orm';
import { db } from '@/lib/db';
import { gameMetadata, userGames, users } from '@/lib/db/schema';
import { isAuthError, requireSession } from '@/lib/auth/dal';
import { buildRecommendation } from '@/lib/algorithm/recommend';
import type {
  GameMetadataFull,
  MemberLibraryEntry,
} from '@/lib/algorithm/types';
import type { RecommendMemberInput } from '@/lib/algorithm/recommend';

const STEAMID64_REGEX = /^7656\d{13}$/;
const MIN_FRIENDS = 1;
const MAX_FRIENDS = 5;

interface RequestBody {
  friendSteamIds?: unknown;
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

    const userRows = await db
      .select({
        id: users.id,
        steamId: users.steamId,
        displayName: users.displayName,
        avatarUrl: users.avatarUrl,
      })
      .from(users)
      .where(inArray(users.steamId, allSteamIds));

    const userBySteamId = new Map(userRows.map((u) => [u.steamId, u]));

    const userIds = userRows.map((u) => u.id);
    const libraryRows = userIds.length
      ? await db
          .select({
            userId: userGames.userId,
            appId: userGames.appId,
            playtimeForever: userGames.playtimeForever,
            playtime2Weeks: userGames.playtime2Weeks,
          })
          .from(userGames)
          .where(inArray(userGames.userId, userIds))
      : [];

    const librariesByUserId = new Map<number, MemberLibraryEntry[]>();
    for (const row of libraryRows) {
      if (!librariesByUserId.has(row.userId)) librariesByUserId.set(row.userId, []);
      librariesByUserId.get(row.userId)!.push({
        appId: row.appId,
        playtimeForever: row.playtimeForever,
        playtime2Weeks: row.playtime2Weeks,
      });
    }

    // A member is present but libraryAccessible=false when no user_games rows
    // exist for them (private library OR find-games hasn't been called for
    // this squad yet).
    const memberInputs: RecommendMemberInput[] = allSteamIds.map((steamId) => {
      const userRow = userBySteamId.get(steamId);
      const library = userRow ? (librariesByUserId.get(userRow.id) ?? []) : [];
      return {
        steamId,
        displayName: userRow?.displayName ?? null,
        avatarUrl: userRow?.avatarUrl ?? null,
        library,
        libraryAccessible: library.length > 0,
      };
    });

    const allAppIds = Array.from(
      new Set(memberInputs.flatMap((m) => m.library.map((g) => g.appId))),
    );
    const metadataRows = allAppIds.length
      ? await db
          .select({
            appId: gameMetadata.appId,
            name: gameMetadata.name,
            genres: gameMetadata.genres,
            categories: gameMetadata.categories,
            tags: gameMetadata.tags,
            metacriticScore: gameMetadata.metacriticScore,
            headerImageUrl: gameMetadata.headerImageUrl,
            isFree: gameMetadata.isFree,
          })
          .from(gameMetadata)
          .where(inArray(gameMetadata.appId, allAppIds))
      : [];

    const metadataByAppId = new Map<number, GameMetadataFull>();
    for (const row of metadataRows) {
      metadataByAppId.set(row.appId, {
        appId: row.appId,
        name: row.name,
        genres: row.genres ?? [],
        categories: row.categories ?? [],
        tags: row.tags ?? [],
        metacriticScore: row.metacriticScore ?? null,
        headerImageUrl: row.headerImageUrl ?? null,
        isFree: row.isFree,
      });
    }

    const response = buildRecommendation({
      members: memberInputs,
      currentUserSteamId: session.steamId,
      metadataByAppId,
    });

    return NextResponse.json(response);
  } catch (err) {
    if (isAuthError(err)) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    }
    console.error('Error in /api/recommend:', err);
    return NextResponse.json(
      { error: 'Internal server error', code: 'UNKNOWN' },
      { status: 500 },
    );
  }
}
