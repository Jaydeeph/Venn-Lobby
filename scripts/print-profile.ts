/**
 * scripts/print-profile.ts
 *
 * Debug/verification utility. Builds a preference profile for a given SteamID
 * using real DB data and prints top genres, tags, and multiplayer mode split.
 *
 * Run with:
 *   npx tsx scripts/print-profile.ts [steamid64]
 *
 * Defaults to a hard-coded SteamID if none supplied. No writes; read-only.
 */
import { loadEnvConfig } from '@next/env';
loadEnvConfig(process.cwd());

import { eq } from 'drizzle-orm';
import { db } from '../src/lib/db';
import { users, userGames, gameMetadata } from '../src/lib/db/schema';
import { buildPreferenceProfile } from '../src/lib/algorithm/preference-profile';

const steamId = process.argv[2] ?? '76561198045637685';

async function main() {
  const [u] = await db.select().from(users).where(eq(users.steamId, steamId)).limit(1);
  if (!u) {
    console.log(`No user found for steamId ${steamId}`);
    process.exit(1);
  }

  const lib = await db
    .select({
      appId: userGames.appId,
      playtimeForever: userGames.playtimeForever,
      playtime2Weeks: userGames.playtime2Weeks,
    })
    .from(userGames)
    .where(eq(userGames.userId, u.id));

  const meta = await db.select().from(gameMetadata);
  const mdMap = new Map(
    meta.map((m) => [
      m.appId,
      {
        appId: m.appId,
        genres: m.genres ?? [],
        categories: m.categories ?? [],
        tags: m.tags ?? [],
        metacriticScore: m.metacriticScore,
      },
    ]),
  );

  const profile = buildPreferenceProfile(lib, mdMap);

  const topGenres = Object.entries(profile.genreAffinity)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5);
  const topTags = Object.entries(profile.tagAffinity)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10);

  const enrichedCount = lib.filter((g) => mdMap.has(g.appId)).length;

  console.log(`Profile for ${u.displayName ?? steamId}`);
  console.log(`  ${lib.length} games in library (${enrichedCount} with metadata)`);
  console.log('  Top 5 genres:');
  if (topGenres.length === 0) console.log('    (none — no enriched games with genres)');
  for (const [g, w] of topGenres) {
    console.log(`    ${(w * 100).toFixed(1).padStart(5)}%  ${g}`);
  }
  console.log('  Top 10 tags:');
  if (topTags.length === 0) console.log('    (none — no enriched games with tags)');
  for (const [t, w] of topTags) {
    console.log(`    ${(w * 100).toFixed(1).padStart(5)}%  ${t}`);
  }
  console.log('  Multiplayer mode split:');
  console.log(`    co-op: ${(profile.multiplayerMode.coop * 100).toFixed(1)}%`);
  console.log(`    pvp:   ${(profile.multiplayerMode.pvp * 100).toFixed(1)}%`);
  console.log(`    mmo:   ${(profile.multiplayerMode.mmo * 100).toFixed(1)}%`);

  process.exit(0);
}

main().catch((err) => {
  console.error('Failed:', err);
  process.exit(1);
});
