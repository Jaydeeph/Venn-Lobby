import { NextResponse } from 'next/server';
import { and, eq, inArray, notInArray, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { gameMetadata, userGames, users } from '@/lib/db/schema';
import { isAuthError, requireSession } from '@/lib/auth/dal';
import { isMultiplayer } from '@/lib/algorithm/multiplayer';
import {
  extractApiKey,
  getOwnedGames,
  getPlayerSummaries,
  isSteamApiError,
  SteamApiError,
} from '@/lib/steam-api';
import type { SteamPlayerSummary } from '@/types/steam';

const STEAMID64_REGEX = /^7656\d{13}$/;
const MIN_FRIENDS = 1;
const MAX_FRIENDS = 5;

interface RequestBody {
  friendSteamIds?: unknown;
}

interface MemberOut {
  steamId: string;
  displayName: string | null;
  avatarUrl: string | null;
  isYou: boolean;
  libraryAccessible: boolean;
  gameCount: number;
}

interface IntersectionGame {
  appId: number;
  name: string | null;
  iconUrl: string | null;
  totalPlaytime: number;
}

interface ResponseBody {
  members: MemberOut[];
  intersection: IntersectionGame[];
  warnings: string[];
}

export async function POST(request: Request) {
  try {
    const session = await requireSession();
    const apiKey = extractApiKey(request);

    let body: RequestBody;
    try {
      body = (await request.json()) as RequestBody;
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body', code: 'BAD_REQUEST' }, { status: 400 });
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

    await db
      .insert(users)
      .values(allSteamIds.map((sid) => ({ steamId: sid })))
      .onConflictDoNothing({ target: users.steamId });

    const summariesResp = await getPlayerSummaries(apiKey, allSteamIds);
    const summaryBySteamId = new Map<string, SteamPlayerSummary>();
    for (const s of summariesResp.response.players) {
      summaryBySteamId.set(s.steamid, s);
    }

    if (summariesResp.response.players.length > 0) {
      await db
        .insert(users)
        .values(
          summariesResp.response.players.map((s) => ({
            steamId: s.steamid,
            displayName: s.personaname,
            avatarUrl: s.avatarfull ?? s.avatarmedium ?? s.avatar ?? null,
            profileVisibility: s.communityvisibilitystate,
          })),
        )
        .onConflictDoUpdate({
          target: users.steamId,
          set: {
            displayName: sql`EXCLUDED.display_name`,
            avatarUrl: sql`EXCLUDED.avatar_url`,
            profileVisibility: sql`EXCLUDED.profile_visibility`,
          },
        });
    }

    const fetchResults = await Promise.allSettled(
      allSteamIds.map(async (steamId) => {
        const resp = await getOwnedGames(apiKey, steamId);
        return { steamId, games: resp.response.games };
      }),
    );

    const userRows = await db
      .select({ id: users.id, steamId: users.steamId })
      .from(users)
      .where(inArray(users.steamId, allSteamIds));
    const userIdBySteamId = new Map(userRows.map((r) => [r.steamId, r.id]));

    const warnings: string[] = [];
    const accessibleSteamIds: string[] = [];
    const gameCountBySteamId = new Map<string, number>();
    const now = new Date();
    const allGamesForMetadata = new Map<number, { name: string; headerImageUrl: string }>();

    for (let i = 0; i < fetchResults.length; i++) {
      const result = fetchResults[i];
      const steamId = allSteamIds[i];
      const displayName = summaryBySteamId.get(steamId)?.personaname ?? steamId;

      if (result.status === 'rejected') {
        const err = result.reason;
        if (err instanceof SteamApiError && err.code === 'INVALID_API_KEY') throw err;
        warnings.push(
          `${displayName}: ${err instanceof Error ? err.message : 'fetch failed'} (skipped)`,
        );
        continue;
      }

      const games = result.value.games;
      if (games === undefined) {
        warnings.push(`${displayName}'s Steam library is private — excluded from matching.`);
        continue;
      }

      const userId = userIdBySteamId.get(steamId);
      if (userId === undefined) {
        warnings.push(`${displayName}: could not look up user record.`);
        continue;
      }

      if (games.length > 0) {
        await db
          .insert(userGames)
          .values(
            games.map((g) => ({
              userId,
              appId: g.appid,
              playtimeForever: g.playtime_forever ?? 0,
              playtime2Weeks: g.playtime_2weeks ?? 0,
              fetchedAt: now,
            })),
          )
          .onConflictDoUpdate({
            target: [userGames.userId, userGames.appId],
            set: {
              playtimeForever: sql`EXCLUDED.playtime_forever`,
              playtime2Weeks: sql`EXCLUDED.playtime_2weeks`,
              fetchedAt: sql`EXCLUDED.fetched_at`,
            },
          });

        await db
          .delete(userGames)
          .where(
            and(
              eq(userGames.userId, userId),
              notInArray(
                userGames.appId,
                games.map((g) => g.appid),
              ),
            ),
          );
      } else {
        await db.delete(userGames).where(eq(userGames.userId, userId));
      }

      for (const g of games) {
        if (typeof g.name === 'string' && !allGamesForMetadata.has(g.appid)) {
          allGamesForMetadata.set(g.appid, {
            name: g.name,
            headerImageUrl: `https://cdn.akamai.steamstatic.com/steam/apps/${g.appid}/header.jpg`,
          });
        }
      }

      accessibleSteamIds.push(steamId);
      gameCountBySteamId.set(steamId, games.length);
    }

    if (allGamesForMetadata.size > 0) {
      await db
        .insert(gameMetadata)
        .values(
          Array.from(allGamesForMetadata.entries()).map(([appId, v]) => ({
            appId,
            name: v.name,
            headerImageUrl: v.headerImageUrl,
            fetchedAt: new Date(0),
          })),
        )
        .onConflictDoUpdate({
          target: gameMetadata.appId,
          set: { name: sql`EXCLUDED.name` },
        });
    }

    let intersection: IntersectionGame[] = [];
    if (accessibleSteamIds.length >= 2) {
      const rows = await db
        .select({
          appId: userGames.appId,
          totalPlaytime: sql<number>`SUM(${userGames.playtimeForever})::int`.mapWith(Number),
          name: gameMetadata.name,
          headerImageUrl: gameMetadata.headerImageUrl,
          categories: gameMetadata.categories,
        })
        .from(userGames)
        .innerJoin(users, eq(users.id, userGames.userId))
        .leftJoin(gameMetadata, eq(gameMetadata.appId, userGames.appId))
        .where(inArray(users.steamId, accessibleSteamIds))
        .groupBy(
          userGames.appId,
          gameMetadata.name,
          gameMetadata.headerImageUrl,
          gameMetadata.categories,
        )
        .having(sql`COUNT(DISTINCT ${userGames.userId}) = ${accessibleSteamIds.length}`)
        .orderBy(sql`SUM(${userGames.playtimeForever}) DESC`);

      // Hide games we know to be singleplayer. When categories are absent
      // (game not yet enriched), keep the row — first-visit users still see
      // their full intersection, and singleplayer titles drop off naturally
      // once enrichment populates categories on subsequent loads.
      intersection = rows
        .filter((r) => !r.categories || r.categories.length === 0 || isMultiplayer(r.categories))
        .map((r) => ({
          appId: r.appId,
          name: r.name,
          iconUrl:
            r.headerImageUrl ??
            `https://cdn.akamai.steamstatic.com/steam/apps/${r.appId}/header.jpg`,
          totalPlaytime: r.totalPlaytime ?? 0,
        }));
    }

    const members: MemberOut[] = allSteamIds.map((steamId) => {
      const summary = summaryBySteamId.get(steamId);
      return {
        steamId,
        displayName: summary?.personaname ?? null,
        avatarUrl: summary?.avatarfull ?? summary?.avatarmedium ?? summary?.avatar ?? null,
        isYou: steamId === session.steamId,
        libraryAccessible: accessibleSteamIds.includes(steamId),
        gameCount: gameCountBySteamId.get(steamId) ?? 0,
      };
    });

    const response: ResponseBody = { members, intersection, warnings };
    return NextResponse.json(response);
  } catch (err) {
    if (isAuthError(err)) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    }
    if (isSteamApiError(err)) {
      const status =
        err.code === 'MISSING_API_KEY' || err.code === 'INVALID_API_KEY'
          ? 401
          : err.code === 'RATE_LIMITED'
            ? 429
            : 502;
      return NextResponse.json({ error: err.message, code: err.code }, { status });
    }
    console.error('Unknown error in /api/squad/find-games:', err);
    return NextResponse.json({ error: 'Internal server error', code: 'UNKNOWN' }, { status: 500 });
  }
}
