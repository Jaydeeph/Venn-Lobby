import { NextResponse } from 'next/server';
import { getSession, isAuthError, requireSession } from '@/lib/auth/dal';
import {
  getVoteTallies,
  getViewerStatus,
  toggleVote,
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

interface PostBody {
  appId?: unknown;
  vote?: unknown;
}

export async function POST(request: Request, { params }: Params) {
  const { sessionId } = await params;
  try {
    const session = await requireSession();

    let body: PostBody;
    try {
      body = (await request.json()) as PostBody;
    } catch {
      return NextResponse.json(
        { error: 'Invalid JSON body', code: 'BAD_REQUEST' },
        { status: 400 },
      );
    }

    const appId =
      typeof body.appId === 'number' && Number.isFinite(body.appId) ? body.appId : null;
    const vote = typeof body.vote === 'boolean' ? body.vote : null;
    if (appId === null || vote === null) {
      return NextResponse.json(
        { error: 'appId (number) and vote (boolean) are required', code: 'BAD_REQUEST' },
        { status: 400 },
      );
    }

    const viewer = await getViewerStatus(sessionId, session.steamId);
    if (!viewer) {
      return NextResponse.json(
        { error: 'Session not found or expired', code: 'NOT_FOUND' },
        { status: 404 },
      );
    }
    if (viewer.status !== 'in-squad') {
      return NextResponse.json(
        { error: 'Only squad members can vote on this lineup', code: 'NOT_IN_SQUAD' },
        { status: 403 },
      );
    }

    await toggleVote(sessionId, session.steamId, appId, vote);

    const { tallies, myVotes } = await getVoteTallies(sessionId, session.steamId);
    const responseBody: VoteSnapshot = {
      tallies,
      myVotes,
      viewerStatus: viewer.status,
      squadSize: viewer.squadSize,
    };
    return NextResponse.json(responseBody);
  } catch (err) {
    if (isAuthError(err)) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
    }
    console.error('Error in POST /api/sessions/:id/votes:', err);
    return NextResponse.json(
      { error: 'Internal server error', code: 'UNKNOWN' },
      { status: 500 },
    );
  }
}
