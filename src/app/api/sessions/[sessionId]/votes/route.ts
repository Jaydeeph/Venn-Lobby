import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth/dal';
import {
  getVoteTallies,
  getViewerStatus,
  type VoteSnapshot,
} from '@/lib/votes-service';

interface Params {
  params: Promise<{ sessionId: string }>;
}

export async function GET(_request: Request, { params }: Params) {
  const { sessionId } = await params;

  const session = await getSession();
  const voterSteamId = session?.steamId ?? null;

  const viewer = await getViewerStatus(sessionId, voterSteamId);
  if (!viewer) {
    return NextResponse.json(
      { error: 'Session not found or expired', code: 'NOT_FOUND' },
      { status: 404 },
    );
  }

  const { tallies, myVotes } = await getVoteTallies(sessionId, voterSteamId);

  const body: VoteSnapshot = {
    tallies,
    myVotes,
    viewerStatus: viewer.status,
    squadSize: viewer.squadSize,
  };
  return NextResponse.json(body);
}
