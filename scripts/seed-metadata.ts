/**
 * scripts/seed-metadata.ts
 *
 * One-time pre-seed to warm the game_metadata cache with ~250 top multiplayer
 * games sourced from SteamSpy's top-100 lists.
 *
 * Run with:
 *   npx tsx scripts/seed-metadata.ts
 *
 * Takes 5–15 minutes depending on rate-limiter state. Idempotent — re-running
 * after an interruption skips rows that are already within TTL.
 */
import { loadEnvConfig } from '@next/env';
loadEnvConfig(process.cwd());

import { enrichAppIds, enrichTagsForAppIds } from '../src/lib/enrichment';
import { steamSpyLimiter } from '../src/lib/rate-limiter';

const LISTS = ['top100in2weeks', 'top100forever', 'top100owned'] as const;
const CHUNK_SIZE = 25;

interface TopListEntry {
  appid: number;
  name?: string;
}

async function fetchTopList(request: string): Promise<number[]> {
  await steamSpyLimiter.take();
  const url = `https://steamspy.com/api.php?request=${request}`;
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) {
    console.warn(`[seed] ${request} → HTTP ${res.status}, skipping`);
    return [];
  }
  const body = (await res.json()) as Record<string, TopListEntry>;
  return Object.values(body)
    .map((e) => e.appid)
    .filter((id): id is number => typeof id === 'number' && id > 0);
}

async function main() {
  console.log('[seed] Collecting appIds from SteamSpy top-100 lists...');
  const all: number[] = [];
  for (const list of LISTS) {
    const ids = await fetchTopList(list);
    console.log(`[seed]   ${list}: ${ids.length} appIds`);
    all.push(...ids);
  }

  const uniqueIds = Array.from(new Set(all));
  console.log(`[seed] Unique appIds after dedup: ${uniqueIds.length}`);

  if (uniqueIds.length === 0) {
    console.error('[seed] No appIds to seed — SteamSpy may be down. Aborting.');
    process.exit(1);
  }

  const chunks: number[][] = [];
  for (let i = 0; i < uniqueIds.length; i += CHUNK_SIZE) {
    chunks.push(uniqueIds.slice(i, i + CHUNK_SIZE));
  }

  for (let i = 0; i < chunks.length; i++) {
    const chunk = chunks[i];
    console.log(
      `[seed] Chunk ${i + 1}/${chunks.length} (${chunk.length} appIds) — enriching...`,
    );
    const [storeResult, tagsResult] = await Promise.all([
      enrichAppIds(chunk),
      enrichTagsForAppIds(chunk),
    ]);
    console.log(
      `[seed]   Store: ${storeResult.enriched.length} enriched, ${storeResult.cached.length} cached, ${storeResult.failed.length} failed`,
    );
    console.log(
      `[seed]   Tags:  ${tagsResult.updated} updated, ${tagsResult.cached} cached, ${tagsResult.skipped} skipped`,
    );
  }

  console.log('[seed] Done.');
  process.exit(0);
}

main().catch((err) => {
  console.error('[seed] Fatal error:', err);
  process.exit(1);
});
