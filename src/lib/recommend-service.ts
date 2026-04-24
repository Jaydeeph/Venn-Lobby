import { inArray } from 'drizzle-orm';
import { db } from '@/lib/db';
import { gameMetadata, userGames, users } from '@/lib/db/schema';
import { buildRecommendation } from '@/lib/algorithm/recommend';
import type { GameMetadataFull, MemberLibraryEntry, ScoringWeights } from '@/lib/algorithm/types';
import type { RecommendMemberInput, RecommendResponse } from '@/lib/algorithm/recommend';

/**
 * Reads the squad's libraries + metadata from the DB and runs the pure
 * recommendation algorithm. Does not refresh from Steam — the client must
 * have called /api/squad/find-games first to populate user_games and
 * game_metadata.
 */
export async function computeRecommendation(
  currentUserSteamId: string,
  friendSteamIds: string[],
  weights?: ScoringWeights,
): Promise<RecommendResponse> {
  const allSteamIds = [currentUserSteamId, ...friendSteamIds];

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

  const ownedAppIdSet = new Set(allAppIds);
  const broaderMetadataRows = await db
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
    .from(gameMetadata);

  const discoveryMetadata = new Map<number, GameMetadataFull>();
  for (const row of broaderMetadataRows) {
    if (ownedAppIdSet.has(row.appId)) continue;
    discoveryMetadata.set(row.appId, {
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

  return buildRecommendation({
    members: memberInputs,
    currentUserSteamId,
    metadataByAppId,
    weights,
    discoveryMetadata,
  });
}
