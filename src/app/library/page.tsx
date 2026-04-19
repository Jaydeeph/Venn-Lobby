'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { AlertCircle, ArrowRight, Clock, LogIn, LogOut, Lock, Settings2, Users } from 'lucide-react';
import { ApiError, apiFetch, MissingKeyError, readJsonOrError } from '@/lib/api-client';
import { useApiKeyHydrated, useApiKeyStore } from '@/stores/api-key';
import { GameCard, type GameCardData } from '@/components/GameCard';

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

function GridSkeleton() {
  return (
    <div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
      {Array.from({ length: 12 }).map((_, i) => (
        <div
          key={i}
          className="overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900/40"
        >
          <div className="aspect-[460/215] animate-pulse bg-zinc-800/50" />
          <div className="space-y-2 p-3">
            <div className="h-3 w-3/4 animate-pulse rounded bg-zinc-800/70" />
            <div className="h-3 w-1/3 animate-pulse rounded bg-zinc-800/50" />
          </div>
        </div>
      ))}
    </div>
  );
}

function NoKeyPanel() {
  return (
    <div className="mt-10 rounded-xl border border-zinc-800 bg-zinc-900/40 p-8 text-center">
      <Lock className="mx-auto h-8 w-8 text-zinc-500" aria-hidden="true" />
      <h2 className="mt-3 text-lg font-semibold">Add your Steam API key to continue</h2>
      <p className="mt-2 text-sm text-zinc-400">
        Your library is fetched through Steam&apos;s API using a key you provide. It stays in your
        browser.
      </p>
      <Link
        href="/"
        className="mt-5 inline-flex items-center justify-center rounded-md bg-sky-500 px-4 py-2 text-sm font-medium text-white hover:bg-sky-400"
      >
        Set up API key
      </Link>
    </div>
  );
}

function PrivateLibraryPanel({ steamId }: { steamId: string }) {
  return (
    <div className="mt-10 rounded-xl border border-amber-900/50 bg-amber-950/20 p-8">
      <div className="flex items-center gap-3">
        <Lock className="h-6 w-6 text-amber-400" aria-hidden="true" />
        <h2 className="text-lg font-semibold">Your Steam library is set to private</h2>
      </div>
      <p className="mt-3 text-sm text-zinc-300">
        VennLobby needs your owned-games list to find matches with your friends. Steam is currently
        hiding it from us.
      </p>
      <ol className="mt-4 list-decimal space-y-1 pl-5 text-sm text-zinc-300">
        <li>
          Open{' '}
          <a
            href={`https://steamcommunity.com/profiles/${steamId}/edit/settings`}
            target="_blank"
            rel="noreferrer noopener"
            className="text-sky-400 hover:underline"
          >
            your Steam privacy settings
          </a>
        </li>
        <li>
          Set <strong>Game details</strong> to <strong>Public</strong> (or <strong>Friends only</strong>
          if you prefer — but then only your Steam friends can squad up with you on VennLobby)
        </li>
        <li>Come back and refresh</li>
      </ol>
    </div>
  );
}

function EmptyLibraryPanel() {
  return (
    <div className="mt-10 rounded-xl border border-zinc-800 bg-zinc-900/40 p-8 text-center">
      <Clock className="mx-auto h-8 w-8 text-zinc-500" aria-hidden="true" />
      <h2 className="mt-3 text-lg font-semibold">Your library looks empty</h2>
      <p className="mt-2 text-sm text-zinc-400">
        Steam didn&apos;t return any games for your account. Buy a game or two and come back.
      </p>
    </div>
  );
}

function ErrorPanel({ error, refetch }: { error: Error; refetch: () => void }) {
  let title = 'Something went wrong';
  let body = error.message;
  let action: { label: string; href?: string; onClick?: () => void } = {
    label: 'Try again',
    onClick: refetch,
  };

  if (error instanceof ApiError) {
    if (error.code === 'UNAUTHORIZED') {
      title = 'Sign in to view your library';
      body = "You're not signed in with Steam yet. It takes a few seconds via Steam OpenID.";
      action = { label: 'Sign in with Steam', href: '/api/auth/signin' };
    } else if (error.code === 'MISSING_API_KEY') {
      title = 'API key missing';
      body = 'Add your Steam API key to continue.';
      action = { label: 'Add API key', href: '/' };
    } else if (error.code === 'INVALID_API_KEY') {
      title = 'Steam rejected your API key';
      body = 'Your key may have been revoked. Replace it in Settings.';
      action = { label: 'Open settings', href: '/settings' };
    } else if (error.code === 'RATE_LIMITED') {
      title = 'Rate-limited by Steam';
      body = 'Wait a minute and try again.';
    }
  }

  return (
    <div className="mt-10 rounded-xl border border-red-900/50 bg-red-950/20 p-8">
      <div className="flex items-center gap-3">
        <AlertCircle className="h-6 w-6 text-red-400" aria-hidden="true" />
        <h2 className="text-lg font-semibold">{title}</h2>
      </div>
      <p className="mt-3 text-sm text-zinc-300">{body}</p>
      <div className="mt-5">
        {action.href ? (
          <Link
            href={action.href}
            className="inline-flex items-center gap-2 rounded-md bg-sky-500 px-4 py-2 text-sm font-medium text-white hover:bg-sky-400"
          >
            {action.label === 'Sign in with Steam' && <LogIn className="h-4 w-4" />}
            {action.label}
          </Link>
        ) : (
          <button
            type="button"
            onClick={action.onClick}
            className="inline-flex items-center gap-2 rounded-md bg-sky-500 px-4 py-2 text-sm font-medium text-white hover:bg-sky-400"
          >
            {action.label}
          </button>
        )}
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
