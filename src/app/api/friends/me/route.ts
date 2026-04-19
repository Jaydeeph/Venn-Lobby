import { NextResponse } from 'next/server';
import {
  extractApiKey,
  getFriendList,
  getPlayerSummaries,
  isSteamApiError,
} from '@/lib/steam-api';
import { isAuthError, requireSession } from '@/lib/auth/dal';
import type { SteamPlayerSummary } from '@/types/steam';

interface FriendOut {
  steamId: string;
  displayName: string;
  avatarUrl: string | null;
  profileVisibility: number;
  personaState: number;
  friendSince: number;
}

const SUMMARY_BATCH_SIZE = 100;

export async function GET(request: Request) {
  try {
    const session = await requireSession();
    const apiKey = extractApiKey(request);

    const friendListResponse = await getFriendList(apiKey, session.steamId);
    const rawFriends = friendListResponse.friendslist?.friends ?? [];

    if (rawFriends.length === 0) {
      return NextResponse.json({ friends: [] });
    }

    const summariesMap = new Map<string, SteamPlayerSummary>();
    for (let i = 0; i < rawFriends.length; i += SUMMARY_BATCH_SIZE) {
      const batch = rawFriends.slice(i, i + SUMMARY_BATCH_SIZE);
      const res = await getPlayerSummaries(
        apiKey,
        batch.map((f) => f.steamid),
      );
      for (const p of res.response.players) {
        summariesMap.set(p.steamid, p);
      }
    }

    const friends: FriendOut[] = rawFriends
      .map((f): FriendOut | null => {
        const summary = summariesMap.get(f.steamid);
        if (!summary) return null;
        return {
          steamId: f.steamid,
          displayName: summary.personaname,
          avatarUrl: summary.avatarfull ?? summary.avatarmedium ?? summary.avatar ?? null,
          profileVisibility: summary.communityvisibilitystate,
          personaState: summary.personastate ?? 0,
          friendSince: f.friend_since,
        };
      })
      .filter((f): f is FriendOut => f !== null)
      .sort((a, b) => {
        const aOnline = a.personaState > 0 ? 0 : 1;
        const bOnline = b.personaState > 0 ? 0 : 1;
        if (aOnline !== bOnline) return aOnline - bOnline;
        return a.displayName.localeCompare(b.displayName, undefined, { sensitivity: 'base' });
      });

    return NextResponse.json({ friends });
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
    console.error('Unknown error in /api/friends/me:', err);
    return NextResponse.json({ error: 'Internal server error', code: 'UNKNOWN' }, { status: 500 });
  }
}
