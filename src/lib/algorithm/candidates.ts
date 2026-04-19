import { isMultiplayer } from './multiplayer';
import type {
  Candidate,
  GameMetadataLite,
  MemberLibrary,
  NearMiss,
} from './types';

const NEAR_MISS_LIMIT = 3;

export function computeCandidates(
  members: MemberLibrary[],
  metadataByAppId: Map<number, GameMetadataLite>,
): { candidates: Candidate[]; nearMisses: NearMiss[] } {
  if (members.length < 2) {
    return { candidates: [], nearMisses: [] };
  }

  const ownersByAppId = new Map<number, Set<string>>();
  const playtimeByAppId = new Map<number, number>();
  for (const m of members) {
    for (const g of m.games) {
      if (!ownersByAppId.has(g.appId)) ownersByAppId.set(g.appId, new Set());
      ownersByAppId.get(g.appId)!.add(m.steamId);
      playtimeByAppId.set(
        g.appId,
        (playtimeByAppId.get(g.appId) ?? 0) + g.playtimeForever,
      );
    }
  }

  const n = members.length;
  const allSteamIds = new Set(members.map((m) => m.steamId));

  const candidates: Candidate[] = [];
  const nearMissesAll: Array<NearMiss & { totalPlaytime: number }> = [];

  for (const [appId, owners] of ownersByAppId.entries()) {
    if (owners.size === n) {
      const meta = metadataByAppId.get(appId);
      if (meta && isMultiplayer(meta.categories)) {
        candidates.push({ appId });
      }
    } else if (owners.size === n - 1) {
      const missingSteamIds: string[] = [];
      for (const id of allSteamIds) {
        if (!owners.has(id)) missingSteamIds.push(id);
      }
      nearMissesAll.push({
        appId,
        missingSteamIds,
        totalPlaytime: playtimeByAppId.get(appId) ?? 0,
      });
    }
  }

  nearMissesAll.sort((a, b) => b.totalPlaytime - a.totalPlaytime);
  const nearMisses = nearMissesAll
    .slice(0, NEAR_MISS_LIMIT)
    .map(({ appId, missingSteamIds }) => ({ appId, missingSteamIds }));

  return { candidates, nearMisses };
}
