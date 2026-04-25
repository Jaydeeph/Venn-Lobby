'use client';

import { Check, LogIn, Lock } from 'lucide-react';
import type { ViewerStatus } from '@/lib/votes-service';

interface Props {
  appId: number;
  sessionId: string;
  count: number;
  isVoted: boolean;
  viewerStatus: ViewerStatus;
  pending: boolean;
  onToggle: (appId: number, next: boolean) => void;
}

export function VoteButton({
  appId,
  sessionId,
  count,
  isVoted,
  viewerStatus,
  pending,
  onToggle,
}: Props) {
  const tallyText = count === 0 ? '' : `${count}`;

  if (viewerStatus === 'signed-out') {
    return (
      <a
        href={`/api/auth/signin?next=/results/${sessionId}`}
        className="inline-flex items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-900/60 px-2 py-1 text-xs font-medium text-zinc-300 hover:bg-zinc-800"
      >
        <LogIn className="h-3.5 w-3.5" aria-hidden="true" /> Sign in to vote
        {tallyText && <span className="text-zinc-500">· {tallyText}</span>}
      </a>
    );
  }

  if (viewerStatus === 'not-in-squad') {
    return (
      <span
        className="inline-flex items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-900/40 px-2 py-1 text-xs font-medium text-zinc-500"
        title="Only squad members can vote on this lineup"
      >
        <Lock className="h-3.5 w-3.5" aria-hidden="true" /> Squad only
        {tallyText && <span>· {tallyText}</span>}
      </span>
    );
  }

  return (
    <button
      type="button"
      disabled={pending}
      onClick={() => onToggle(appId, !isVoted)}
      className={
        isVoted
          ? 'inline-flex items-center gap-1.5 rounded-md border border-emerald-700 bg-emerald-900/40 px-2 py-1 text-xs font-semibold text-emerald-100 hover:bg-emerald-900/60 disabled:opacity-60'
          : 'inline-flex items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-900/60 px-2 py-1 text-xs font-medium text-zinc-200 hover:bg-zinc-800 disabled:opacity-60'
      }
    >
      {isVoted ? (
        <>
          <Check className="h-3.5 w-3.5" aria-hidden="true" /> I&apos;m in
        </>
      ) : (
        <>I&apos;d play this</>
      )}
      {tallyText && (
        <span className={isVoted ? 'text-emerald-200' : 'text-zinc-500'}>· {tallyText}</span>
      )}
    </button>
  );
}
