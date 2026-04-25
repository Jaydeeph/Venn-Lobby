'use client';

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { GameCard } from '@/components/GameCard';
import { VoteButton } from '@/components/VoteButton';
import type { VoteSnapshot } from '@/lib/votes-service';
import type { RecommendResponse } from '@/lib/algorithm/recommend';

interface Props {
  sessionId: string;
  result: RecommendResponse;
}

const POLL_INTERVAL_MS = 5000;

async function fetchVotes(sessionId: string): Promise<VoteSnapshot> {
  const res = await fetch(`/api/sessions/${sessionId}/votes`);
  if (!res.ok) throw new Error(`Failed with ${res.status}`);
  return (await res.json()) as VoteSnapshot;
}

async function postVote(
  sessionId: string,
  appId: number,
  vote: boolean,
): Promise<VoteSnapshot> {
  const res = await fetch(`/api/sessions/${sessionId}/votes`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ appId, vote }),
  });
  if (!res.ok) throw new Error(`Failed with ${res.status}`);
  return (await res.json()) as VoteSnapshot;
}

export function SquadResults({ sessionId, result }: Props) {
  const qc = useQueryClient();
  const queryKey = ['votes', sessionId] as const;

  const votesQuery = useQuery<VoteSnapshot, Error>({
    queryKey,
    queryFn: () => fetchVotes(sessionId),
    refetchInterval: POLL_INTERVAL_MS,
  });

  const toggleMutation = useMutation<VoteSnapshot, Error, { appId: number; vote: boolean }>({
    mutationFn: ({ appId, vote }) => postVote(sessionId, appId, vote),
    onSuccess: (data) => qc.setQueryData(queryKey, data),
  });

  const tallies = votesQuery.data?.tallies ?? {};
  const myVotes = votesQuery.data?.myVotes ?? [];
  const viewerStatus = votesQuery.data?.viewerStatus ?? 'signed-out';
  const pending = toggleMutation.isPending;

  const handleToggle = (appId: number, next: boolean) => {
    toggleMutation.mutate({ appId, vote: next });
  };

  const renderVoteButton = (appId: number) => (
    <VoteButton
      appId={appId}
      sessionId={sessionId}
      count={tallies[String(appId)] ?? 0}
      isVoted={myVotes.includes(appId)}
      viewerStatus={viewerStatus}
      pending={pending}
      onToggle={handleToggle}
    />
  );

  return (
    <>
      {result.recommendations.length > 0 && (
        <section className="mt-8">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-500">
            Top recommendations
          </h2>
          <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
            {result.recommendations.map((g, i) => (
              <div key={g.appId} className="flex flex-col gap-2">
                <GameCard
                  priority={i < 4}
                  game={{
                    appId: g.appId,
                    name: g.name,
                    iconUrl: g.headerImageUrl,
                    playtimeForever: 0,
                    playtime2Weeks: 0,
                    categories: g.categories,
                    isFree: g.isFree,
                    matchPercent: g.matchPercent,
                    why: g.why,
                  }}
                />
                {renderVoteButton(g.appId)}
              </div>
            ))}
          </div>
        </section>
      )}

      {result.discovery && result.discovery.length > 0 && (
        <section className="mt-10">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-500">
            Games to try together
          </h2>
          <p className="mt-1 text-xs text-zinc-600">
            Nobody in this squad owns these yet — picked to fit collective taste
          </p>
          <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
            {result.discovery.map((g, i) => (
              <div key={g.appId} className="flex flex-col gap-2">
                <GameCard
                  priority={i < 4}
                  game={{
                    appId: g.appId,
                    name: g.name,
                    iconUrl: g.headerImageUrl,
                    playtimeForever: 0,
                    playtime2Weeks: 0,
                    categories: g.categories,
                    isFree: g.isFree,
                    matchPercent: g.matchPercent,
                  }}
                />
                {renderVoteButton(g.appId)}
              </div>
            ))}
          </div>
        </section>
      )}

      {result.nearMisses.length > 0 && (
        <section className="mt-10">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-500">
            Near misses
          </h2>
          <p className="mt-1 text-xs text-zinc-600">
            Games most of the squad owns — see who&apos;s missing below each card
          </p>
          <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
            {result.nearMisses.map((nm, i) => (
              <div
                key={nm.appId}
                className="flex flex-col gap-2 overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900/40"
              >
                <GameCard
                  priority={i < 4}
                  game={{
                    appId: nm.appId,
                    name: nm.name,
                    iconUrl: nm.headerImageUrl,
                    playtimeForever: 0,
                    playtime2Weeks: 0,
                  }}
                />
                <p className="border-t border-zinc-800 bg-amber-950/10 px-3 py-2 text-xs text-amber-200/90">
                  Missing: {nm.missingDisplayNames.join(', ')}
                </p>
                <div className="px-3 pb-3">{renderVoteButton(nm.appId)}</div>
              </div>
            ))}
          </div>
        </section>
      )}
    </>
  );
}
