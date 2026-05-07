'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, Dices, LogOut, Settings2, Users } from 'lucide-react';
import { ApiError, apiFetch, MissingKeyError, readJsonOrError } from '@/lib/api-client';
import { useApiKeyHydrated, useApiKeyStore } from '@/stores/api-key';
import { GameCard, type GameCardData } from '@/components/GameCard';
import {
  GridSkeleton,
  NoKeyPanel,
  PrivateLibraryPanel,
  EmptyLibraryPanel,
  ErrorPanel,
} from '@/components/LibraryStates';

interface LibraryResponse {
  user: {
    steamId: string;
    displayName: string | null;
    avatarUrl: string | null;
    profileVisibility: number | null;
  };
  games: GameCardData[];
  privateLibrary?: boolean;
  fetchedAt: string;
  cache: 'hit' | 'miss';
}

export default function LibraryPage() {
  const hydrated = useApiKeyHydrated();
  const apiKey = useApiKeyStore((s) => s.apiKey);
  const hasKey = hydrated && Boolean(apiKey);

  const query = useQuery<LibraryResponse, Error>({
    queryKey: ['library', 'me'],
    enabled: hasKey,
    retry: (failureCount, err) => {
      if (err instanceof ApiError && (err.status === 401 || err.status === 429)) return false;
      return failureCount < 2;
    },
    queryFn: async () => {
      try {
        const res = await apiFetch('/api/library/me');
        return await readJsonOrError<LibraryResponse>(res);
      } catch (err) {
        if (err instanceof MissingKeyError) throw new ApiError(err.message, 'MISSING_API_KEY', 401);
        throw err;
      }
    },
  });

  return (
    <div className="flex-1 bg-zinc-950 text-zinc-50">
      <div className="mx-auto max-w-6xl px-6 py-10">
        <Header data={query.data} isLoading={query.isLoading} />

        {!hydrated ? (
          <GridSkeleton />
        ) : !hasKey ? (
          <NoKeyPanel />
        ) : query.isLoading ? (
          <GridSkeleton />
        ) : query.isError ? (
          <ErrorPanel error={query.error} refetch={() => query.refetch()} />
        ) : query.data?.privateLibrary ? (
          <PrivateLibraryPanel steamId={query.data.user.steamId} />
        ) : query.data && query.data.games.length === 0 ? (
          <EmptyLibraryPanel />
        ) : query.data ? (
          <>
            <div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
              {query.data.games.map((g, i) => (
                <GameCard key={g.appId} game={g} priority={i < 4} />
              ))}
            </div>
            <p className="mt-6 text-center text-xs text-zinc-600">
              {query.data.games.length} games · {query.data.cache === 'hit' ? 'cached' : 'fresh'} ·
              last fetched {formatRelative(query.data.fetchedAt)}
            </p>
          </>
        ) : null}
      </div>
    </div>
  );
}

function Header({
  data,
  isLoading,
}: {
  data: LibraryResponse | undefined;
  isLoading: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4">
      <div>
        <Link
          href="/"
          className="text-xs uppercase tracking-widest text-sky-400 hover:underline"
        >
          ← VennLobby
        </Link>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">Your library</h1>
        {data?.user.displayName && (
          <p className="mt-1 text-sm text-zinc-400">
            Signed in as <span className="text-zinc-200">{data.user.displayName}</span>
          </p>
        )}
        {isLoading && <p className="mt-1 text-sm text-zinc-500">Loading…</p>}
      </div>
      <div className="flex items-center gap-4">
        <Link
          href="/squad"
          className="inline-flex items-center gap-1.5 rounded-md bg-sky-500 px-3 py-1.5 text-sm font-medium text-white transition-colors hover:bg-sky-400"
        >
          <Users className="h-4 w-4" aria-hidden="true" />
          Pick squad
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Link>
        <Link
          href="/spin"
          className="inline-flex items-center gap-1.5 rounded-md border border-sky-500 bg-sky-500/10 px-3 py-1.5 text-sm font-medium text-sky-200 transition-colors hover:bg-sky-500/20"
        >
          <Dices className="h-4 w-4" aria-hidden="true" />
          Spin to decide
        </Link>
        <Link
          href="/settings"
          className="inline-flex items-center gap-1.5 text-sm text-zinc-400 hover:text-zinc-200"
        >
          <Settings2 className="h-4 w-4" aria-hidden="true" />
          Settings
        </Link>
        <form action="/api/auth/signout" method="POST">
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 text-sm text-zinc-400 hover:text-zinc-200"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            Sign out
          </button>
        </form>
      </div>
    </div>
  );
}

function formatRelative(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  if (diffMs < 60_000) return 'just now';
  const mins = Math.round(diffMs / 60_000);
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return `${days} d ago`;
}
