import { and, eq, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { squadVotes } from '@/lib/db/schema';
import { getSquadSession } from '@/lib/sessions';

export type ViewerStatus = 'signed-out' | 'not-in-squad' | 'in-squad';

export interface VoteSnapshot {
  tallies: Record<string, number>;
  myVotes: number[];
  viewerStatus: ViewerStatus;
  squadSize: number;
}

export async function getViewerStatus(
  sessionId: string,
  voterSteamId: string | null,
): Promise<{ status: ViewerStatus; squadSize: number } | null> {
  const session = await getSquadSession(sessionId);
  if (!session) return null;
  const squadSize = session.steamIds.length;
  if (!voterSteamId) return { status: 'signed-out', squadSize };
  if (!session.steamIds.includes(voterSteamId)) {
    return { status: 'not-in-squad', squadSize };
  }
  return { status: 'in-squad', squadSize };
}

export async function getVoteTallies(
  sessionId: string,
  voterSteamId: string | null,
): Promise<{ tallies: Record<string, number>; myVotes: number[] }> {
  const tallyRows = await db
    .select({
      appId: squadVotes.appId,
      count: sql<number>`count(*)::int`,
    })
    .from(squadVotes)
    .where(eq(squadVotes.sessionId, sessionId))
    .groupBy(squadVotes.appId);

  const tallies: Record<string, number> = {};
  for (const row of tallyRows) {
    tallies[String(row.appId)] = row.count;
  }

  let myVotes: number[] = [];
  if (voterSteamId) {
    const myRows = await db
      .select({ appId: squadVotes.appId })
      .from(squadVotes)
      .where(
        and(
          eq(squadVotes.sessionId, sessionId),
          eq(squadVotes.voterSteamId, voterSteamId),
        ),
      );
    myVotes = myRows.map((r) => r.appId);
  }

  return { tallies, myVotes };
}

export async function toggleVote(
  sessionId: string,
  voterSteamId: string,
  appId: number,
  vote: boolean,
): Promise<void> {
  if (vote) {
    await db
      .insert(squadVotes)
      .values({ sessionId, voterSteamId, appId })
      .onConflictDoNothing();
  } else {
    await db
      .delete(squadVotes)
      .where(
        and(
          eq(squadVotes.sessionId, sessionId),
          eq(squadVotes.voterSteamId, voterSteamId),
          eq(squadVotes.appId, appId),
        ),
      );
  }
}
