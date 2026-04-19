import { inArray, sql } from 'drizzle-orm';
import { db } from './db';
import { gameMetadata } from './db/schema';
import { fetchStoreAppDetails, isStoreApiError } from './steam-store';
import { fetchSteamSpyAppDetails } from './steam-spy';
import type { StoreAppData } from '@/types/steam';

export const STORE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const STEAMSPY_TTL_MS = 14 * 24 * 60 * 60 * 1000;

export interface EnrichedSummary {
  appId: number;
  name: string;
  isFree: boolean;
  genres: Array<{ id: string; description: string }>;
  categories: Array<{ id: number; description: string }>;
  headerImageUrl: string | null;
  releaseDate: string | null;
  metacriticScore: number | null;
}

export interface FailedEntry {
  appId: number;
  reason: string;
}

export interface EnrichmentResult {
  enriched: EnrichedSummary[];
  cached: number[];
  failed: FailedEntry[];
}

function headerImage(data: StoreAppData): string {
  return (
    data.header_image ?? `https://cdn.akamai.steamstatic.com/steam/apps/${data.steam_appid}/header.jpg`
  );
}

export async function enrichAppIds(appIds: number[]): Promise<EnrichmentResult> {
  const uniqueIds = Array.from(new Set(appIds));
  if (uniqueIds.length === 0) {
    return { enriched: [], cached: [], failed: [] };
  }

  const existing = (await db
    .select({
      appId: gameMetadata.appId,
      fetchedAt: gameMetadata.fetchedAt,
      name: gameMetadata.name,
      isFree: gameMetadata.isFree,
      genres: gameMetadata.genres,
      categories: gameMetadata.categories,
      headerImageUrl: gameMetadata.headerImageUrl,
      releaseDate: gameMetadata.releaseDate,
      metacriticScore: gameMetadata.metacriticScore,
    })
    .from(gameMetadata)
    .where(inArray(gameMetadata.appId, uniqueIds))) as Array<{
    appId: number;
    fetchedAt: Date;
    name: string;
    isFree: boolean;
    genres: Array<{ id: string; description: string }> | null;
    categories: Array<{ id: number; description: string }> | null;
    headerImageUrl: string | null;
    releaseDate: string | null;
    metacriticScore: number | null;
  }>;
  const rowByAppId = new Map(existing.map((r) => [r.appId, r]));

  const now = Date.now();
  const enriched: EnrichedSummary[] = [];
  const cached: number[] = [];
  const toFetch: number[] = [];
  for (const id of uniqueIds) {
    const row = rowByAppId.get(id);
    if (row && now - row.fetchedAt.getTime() < STORE_TTL_MS) {
      enriched.push({
        appId: row.appId,
        name: row.name,
        isFree: row.isFree,
        genres: row.genres ?? [],
        categories: row.categories ?? [],
        headerImageUrl: row.headerImageUrl,
        releaseDate: row.releaseDate,
        metacriticScore: row.metacriticScore,
      });
      cached.push(id);
    } else {
      toFetch.push(id);
    }
  }

  const failed: FailedEntry[] = [];

  for (const appId of toFetch) {
    let data: StoreAppData | null;
    try {
      data = await fetchStoreAppDetails(appId);
    } catch (err) {
      const code = isStoreApiError(err) ? err.code : 'UNKNOWN';
      console.error(`[enrichment] appId=${appId} failed: ${code}`, err);
      failed.push({ appId, reason: code });
      continue;
    }
    if (!data) {
      failed.push({ appId, reason: 'NOT_FOUND' });
      continue;
    }

    const summary: EnrichedSummary = {
      appId,
      name: data.name,
      isFree: data.is_free,
      genres: data.genres ?? [],
      categories: data.categories ?? [],
      headerImageUrl: headerImage(data),
      releaseDate: data.release_date?.date ?? null,
      metacriticScore: data.metacritic?.score ?? null,
    };

    await db
      .insert(gameMetadata)
      .values({
        appId,
        name: summary.name,
        genres: summary.genres,
        categories: summary.categories,
        headerImageUrl: summary.headerImageUrl,
        releaseDate: summary.releaseDate,
        metacriticScore: summary.metacriticScore,
        isFree: summary.isFree,
        fetchedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: gameMetadata.appId,
        set: {
          name: sql`EXCLUDED.name`,
          genres: sql`EXCLUDED.genres`,
          categories: sql`EXCLUDED.categories`,
          headerImageUrl: sql`EXCLUDED.header_image_url`,
          releaseDate: sql`EXCLUDED.release_date`,
          metacriticScore: sql`EXCLUDED.metacritic_score`,
          isFree: sql`EXCLUDED.is_free`,
          fetchedAt: sql`EXCLUDED.fetched_at`,
        },
      });

    enriched.push(summary);
  }

  return { enriched, cached, failed };
}

export interface TagEnrichmentResult {
  updated: number;
  cached: number;
  skipped: number;
}

export async function enrichTagsForAppIds(
  appIds: number[],
): Promise<TagEnrichmentResult> {
  const uniqueIds = Array.from(new Set(appIds));
  if (uniqueIds.length === 0) {
    return { updated: 0, cached: 0, skipped: 0 };
  }

  const existing = (await db
    .select({
      appId: gameMetadata.appId,
      steamspyFetchedAt: gameMetadata.steamspyFetchedAt,
    })
    .from(gameMetadata)
    .where(inArray(gameMetadata.appId, uniqueIds))) as Array<{
    appId: number;
    steamspyFetchedAt: Date | null;
  }>;
  const freshnessByAppId = new Map(existing.map((r) => [r.appId, r.steamspyFetchedAt]));

  const now = Date.now();
  const toFetch: number[] = [];
  let cached = 0;
  for (const id of uniqueIds) {
    const fetchedAt = freshnessByAppId.get(id);
    if (fetchedAt && now - fetchedAt.getTime() < STEAMSPY_TTL_MS) {
      cached++;
    } else {
      toFetch.push(id);
    }
  }

  let updated = 0;
  let skipped = 0;

  for (const appId of toFetch) {
    const data = await fetchSteamSpyAppDetails(appId);
    if (data === null) {
      skipped++;
      continue;
    }

    const tagsArray = Object.entries(data.tags)
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count);

    await db
      .insert(gameMetadata)
      .values({
        appId,
        name: data.name,
        tags: tagsArray,
        steamspyFetchedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: gameMetadata.appId,
        set: {
          tags: sql`EXCLUDED.tags`,
          steamspyFetchedAt: sql`EXCLUDED.steamspy_fetched_at`,
        },
      });

    updated++;
  }

  return { updated, cached, skipped };
}
