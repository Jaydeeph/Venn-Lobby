import { NextResponse } from 'next/server';
import { and, desc, eq, inArray, notInArray, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { gameMetadata, userGames, users } from '@/lib/db/schema';
import { isAuthError, requireSession } from '@/lib/auth/dal';
import {
  extractApiKey,
  getOwnedGames,
  getPlayerSummaries,
  isSteamApiError,
} from '@/lib/steam-api';

const CACHE_TTL_MS = 15 * 60 * 1000;

interface LibraryGame {
  appId: number;
  name: string | null;
  iconUrl: string | null;
  playtimeForever: number;
  playtime2Weeks: number;
}

interface LibraryResponse {
  user: {
    steamId: string;
    displayName: string | null;
    avatarUrl: string | null;
    profileVisibility: number | null;
  };
  games: LibraryGame[];
  privateLibrary?: boolean;
  fetchedAt: string;
  cache: 'hit' | 'miss';
}

export async function GET(request: Request) {
  try {
    const session = await requireSession();
    const apiKey = extractApiKey(request);

    const freshRow = await db
      .select({ maxFetchedAt: sql<string | null>`MAX(${userGames.fetchedAt})::text` })
      .from(userGames)
      .where(eq(userGames.userId, session.userId));

    const maxFetchedAt = freshRow[0]?.maxFetchedAt ? new Date(freshRow[0].maxFetchedAt) : null;
    const cacheFresh =
      maxFetchedAt !== null && Date.now() - maxFetchedAt.getTime() < CACHE_TTL_MS;

    if (cacheFresh) {
      const [user] = await db
        .select()
        .from(users)
        .where(eq(users.id, session.userId))
        .limit(1);
      const rows = await db
        .select({
          appId: userGames.appId,
          playtimeForever: userGames.playtimeForever,
          playtime2Weeks: userGames.playtime2Weeks,
          name: gameMetadata.name,
          headerImageUrl: gameMetadata.headerImageUrl,
        })
        .from(userGames)
        .leftJoin(gameMetadata, eq(userGames.appId, gameMetadata.appId))
        .where(eq(userGames.userId, session.userId))
        .orderBy(desc(userGames.playtimeForever));

      const payload: LibraryResponse = {
        user: {
          steamId: user?.steamId ?? session.steamId,
          displayName: user?.displayName ?? null,
          avatarUrl: user?.avatarUrl ?? null,
          profileVisibility: user?.profileVisibility ?? null,
        },
        games: rows.map((r) => ({
          appId: r.appId,
          name: r.name,
          iconUrl: r.headerImageUrl,
          playtimeForever: r.playtimeForever,
          playtime2Weeks: r.playtime2Weeks,
        })),
        fetchedAt: maxFetchedAt.toISOString(),
        cache: 'hit',
      };
      return NextResponse.json(payload);
    }

    const [summariesResponse, ownedResponse] = await Promise.all([
      getPlayerSummaries(apiKey, [session.steamId]),
      getOwnedGames(apiKey, session.steamId),
    ]);

    const player = summariesResponse.response.players[0];
    if (!player) {
      return NextResponse.json(
        { error: 'Steam returned no profile for your SteamID', code: 'NO_PROFILE' },
        { status: 502 },
      );
    }

    await db
      .update(users)
      .set({
        displayName: player.personaname,
        avatarUrl: player.avatarfull ?? player.avatarmedium ?? player.avatar ?? null,
        profileVisibility: player.communityvisibilitystate,
        lastLogin: sql`NOW()`,
      })
      .where(eq(users.id, session.userId));

    const steamGames = ownedResponse.response.games;
    const isPrivateLibrary = steamGames === undefined;

    const now = new Date();
    const fetchedAtIso = now.toISOString();

    if (isPrivateLibrary) {
      await db.delete(userGames).where(eq(userGames.userId, session.userId));
      const payload: LibraryResponse = {
        user: {
          steamId: player.steamid,
          displayName: player.personaname,
          avatarUrl: player.avatarfull ?? null,
          profileVisibility: player.communityvisibilitystate,
        },
        games: [],
        privateLibrary: true,
        fetchedAt: fetchedAtIso,
        cache: 'miss',
      };
      return NextResponse.json(payload);
    }

    const games = steamGames;
    const freshAppIds = games.map((g) => g.appid);

    // neon-http has no transactions; each statement is atomic on its own.
    // Order: upsert fresh rows first, then prune stale ones, so there's never
    // a window where the user's library looks empty.
    if (games.length > 0) {
      await db
        .insert(userGames)
        .values(
          games.map((g) => ({
            userId: session.userId,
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
            eq(userGames.userId, session.userId),
            notInArray(userGames.appId, freshAppIds),
          ),
        );
    } else {
      await db.delete(userGames).where(eq(userGames.userId, session.userId));
    }

    const metadataValues = games
      .filter((g): g is typeof g & { name: string } => typeof g.name === 'string')
      .map((g) => ({
        appId: g.appid,
        name: g.name,
        headerImageUrl: `https://cdn.akamai.steamstatic.com/steam/apps/${g.appid}/header.jpg`,
        // fetched_at=epoch signals "only name/icon set; Phase-3 enrichment still needed"
        fetchedAt: new Date(0),
      }));

    if (metadataValues.length > 0) {
      await db
        .insert(gameMetadata)
        .values(metadataValues)
        .onConflictDoUpdate({
          target: gameMetadata.appId,
          set: {
            name: sql`EXCLUDED.name`,
            // Don't overwrite headerImageUrl or fetched_at — preserve any
            // Phase-3 enrichment that already populated this row.
          },
        });
    }

    const appIds = games.map((g) => g.appid);
    const metaRows = appIds.length
      ? await db
          .select({ appId: gameMetadata.appId, headerImageUrl: gameMetadata.headerImageUrl })
          .from(gameMetadata)
          .where(inArray(gameMetadata.appId, appIds))
      : [];
    const iconByAppId = new Map(metaRows.map((r) => [r.appId, r.headerImageUrl]));

    const payload: LibraryResponse = {
      user: {
        steamId: player.steamid,
        displayName: player.personaname,
        avatarUrl: player.avatarfull ?? null,
        profileVisibility: player.communityvisibilitystate,
      },
      games: games
        .map<LibraryGame>((g) => ({
          appId: g.appid,
          name: g.name ?? null,
          iconUrl:
            iconByAppId.get(g.appid) ??
            `https://cdn.akamai.steamstatic.com/steam/apps/${g.appid}/header.jpg`,
          playtimeForever: g.playtime_forever ?? 0,
          playtime2Weeks: g.playtime_2weeks ?? 0,
        }))
        .sort((a, b) => b.playtimeForever - a.playtimeForever),
      fetchedAt: fetchedAtIso,
      cache: 'miss',
    };
    return NextResponse.json(payload);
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
    console.error('Unknown error in /api/library/me:', err);
    return NextResponse.json({ error: 'Internal server error', code: 'UNKNOWN' }, { status: 500 });
  }
}
