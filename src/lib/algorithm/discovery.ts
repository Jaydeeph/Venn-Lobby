import { isMultiplayer } from './multiplayer';
import type { GameMetadataLite } from './types';

export function selectDiscoveryCandidates(
  metadataByAppId: ReadonlyMap<number, GameMetadataLite>,
  ownedAppIds: ReadonlySet<number>,
): GameMetadataLite[] {
  const out: GameMetadataLite[] = [];
  for (const [appId, meta] of metadataByAppId.entries()) {
    if (ownedAppIds.has(appId)) continue;
    if (!isMultiplayer(meta.categories)) continue;
    out.push(meta);
  }
  return out;
}
