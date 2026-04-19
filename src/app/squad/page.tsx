'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AlertCircle, ArrowRight, ChevronLeft, LogIn, Search, Users } from 'lucide-react';
import { ApiError, apiFetch, MissingKeyError, readJsonOrError } from '@/lib/api-client';
import { useApiKeyHydrated, useApiKeyStore } from '@/stores/api-key';
import { useSession } from '@/hooks/use-session';
import { FriendCard, type FriendCardData } from '@/components/FriendCard';
import { ManualSteamIdInput, type ManualEntry } from '@/components/ManualSteamIdInput';
import { ProfileVisibility } from '@/types/steam';

interface FriendsResponse {
  friends: FriendCardData[];
}

const MIN_FRIENDS = 1;
const MAX_FRIENDS = 5;

export default function SquadPage() {
  const router = useRouter();
  const hydrated = useApiKeyHydrated();
  const apiKey = useApiKeyStore((s) => s.apiKey);
  const session = useSession();
  const user = session.data?.user ?? null;

  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [manualEntries, setManualEntries] = useState<ManualEntry[]>([]);
  const [search, setSearch] = useState('');

  const enabled = hydrated && Boolean(apiKey) && Boolean(user);

  const friendsQuery = useQuery<FriendsResponse, Error>({
    queryKey: ['friends', 'me'],
    enabled,
    retry: (failureCount, err) => {
      if (err instanceof ApiError && (err.status === 401 || err.status === 429)) return false;
      return failureCount < 2;
    },
    queryFn: async () => {
      try {
        const res = await apiFetch('/api/friends/me');
        return await readJsonOrError<FriendsResponse>(res);
      } catch (err) {
        if (err instanceof MissingKeyError) throw new ApiError(err.message, 'MISSING_API_KEY', 401);
        throw err;
      }
    },
  });

  const toggle = (steamId: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(steamId)) {
        next.delete(steamId);
      } else if (next.size < MAX_FRIENDS) {
        next.add(steamId);
      }
      return next;
    });
  };

  const addManualEntry = (entry: ManualEntry) => {
    if (user?.steamId === entry.steamId) return;
    setManualEntries((prev) =>
      prev.some((e) => e.steamId === entry.steamId) ? prev : [...prev, entry],
    );
    setSelected((prev) => {
      if (prev.size >= MAX_FRIENDS) return prev;
      const next = new Set(prev);
      next.add(entry.steamId);
      return next;
    });
  };

  const removeManualEntry = (steamId: string) => {
    setManualEntries((prev) => prev.filter((e) => e.steamId !== steamId));
    setSelected((prev) => {
      const next = new Set(prev);
      next.delete(steamId);
      return next;
    });
  };

  const visibleFriends = useMemo(() => {
    const all = friendsQuery.data?.friends ?? [];
    if (!search.trim()) return all;
    const q = search.trim().toLowerCase();
    return all.filter((f) => f.displayName.toLowerCase().includes(q));
  }, [friendsQuery.data, search]);

  const canFindGames = selected.size >= MIN_FRIENDS;

  const goToReady = () => {
    if (!canFindGames) return;
    const ids = Array.from(selected).join(',');
    router.push(`/squad/ready?ids=${ids}`);
  };

  return (
    <div className="flex-1 bg-zinc-950 text-zinc-50">
      <div className="mx-auto max-w-5xl px-6 py-10 pb-36">
        <Link
          href="/library"
          className="inline-flex items-center gap-1 text-sm text-zinc-400 hover:text-zinc-200"
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" /> Library
        </Link>

        <h1 className="mt-4 text-3xl font-semibold tracking-tight">Pick your squad</h1>
        <p className="mt-2 max-w-2xl text-zinc-400">
          Choose {MIN_FRIENDS}–{MAX_FRIENDS} friends (or paste their SteamIDs below). We&apos;ll
          find games you all own and can play together.
        </p>

        {!hydrated ? (
          <ListSkeleton />
        ) : !apiKey ? (
          <InlinePanel
            tone="neutral"
            title="Add your Steam API key first"
            body="VennLobby uses your key to read your friend list. It stays in your browser."
            action={{ label: 'Set up API key', href: '/' }}
          />
        ) : !user ? (
          <InlinePanel
            tone="neutral"
            icon={<LogIn className="h-5 w-5" aria-hidden="true" />}
            title="Sign in with Steam to see your friends"
            body="Steam OpenID takes a few seconds."
            action={{ label: 'Sign in with Steam', href: '/api/auth/signin' }}
          />
        ) : friendsQuery.isError ? (
          <ErrorPanel error={friendsQuery.error} refetch={() => friendsQuery.refetch()} />
        ) : (
          <>
            <div className="mt-8 space-y-3">
              <div className="relative">
                <Search
                  className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  placeholder="Search friends…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="w-full rounded-md border border-zinc-800 bg-zinc-900/40 py-2 pl-9 pr-3 text-sm text-zinc-100 placeholder-zinc-600 focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
                  disabled={friendsQuery.isLoading}
                />
              </div>
            </div>

            {friendsQuery.isLoading ? (
              <ListSkeleton />
            ) : visibleFriends.length === 0 && !search ? (
              <InlinePanel
                tone="neutral"
                icon={<Users className="h-5 w-5" aria-hidden="true" />}
                title="No friends found"
                body="Either your Steam friend list is empty or hidden from us. You can still paste friend SteamIDs below."
              />
            ) : (
              <>
                <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {visibleFriends.map((f) => {
                    const disabledReason =
                      f.profileVisibility !== ProfileVisibility.Public
                        ? "Their Steam profile isn't public, so we can't see their games"
                        : !selected.has(f.steamId) && selected.size >= MAX_FRIENDS
                          ? `You can pick at most ${MAX_FRIENDS} friends`
                          : undefined;
                    return (
                      <FriendCard
                        key={f.steamId}
                        friend={f}
                        selected={selected.has(f.steamId)}
                        onToggle={() => toggle(f.steamId)}
                        disabledReason={disabledReason}
                      />
                    );
                  })}
                </div>
                {visibleFriends.length === 0 && search && (
                  <p className="mt-4 text-center text-sm text-zinc-500">
                    No friends match &ldquo;{search}&rdquo;.
                  </p>
                )}
              </>
            )}

            <section className="mt-12 rounded-lg border border-zinc-800 bg-zinc-900/40 p-5">
              <h2 className="text-sm font-semibold text-zinc-100">Add someone who isn&apos;t in your friends list</h2>
              <p className="mt-1 text-xs text-zinc-500">
                Paste a 17-digit SteamID64, or a{' '}
                <code className="rounded bg-zinc-800 px-1">steamcommunity.com/profiles/…</code> URL.
                {' '}
                <span className="text-zinc-600">(Vanity /id/ URLs land next session.)</span>
              </p>
              <div className="mt-4">
                <ManualSteamIdInput
                  onAdd={addManualEntry}
                  forbidSteamId={user?.steamId}
                  alreadyAdded={manualEntries.map((e) => e.steamId)}
                />
              </div>

              {manualEntries.length > 0 && (
                <ul className="mt-5 space-y-2">
                  {manualEntries.map((e) => (
                    <li
                      key={e.steamId}
                      className="flex items-center justify-between rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-sm"
                    >
                      <span className="font-mono text-zinc-200">{e.steamId}</span>
                      <button
                        type="button"
                        onClick={() => removeManualEntry(e.steamId)}
                        className="text-xs text-zinc-400 hover:text-zinc-200"
                      >
                        Remove
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </div>

      {enabled && (
        <div className="fixed inset-x-0 bottom-0 border-t border-zinc-800 bg-zinc-950/95 backdrop-blur">
          <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-6 py-4">
            <div className="text-sm">
              <span className="font-semibold text-zinc-100">
                {selected.size} / {MAX_FRIENDS}
              </span>{' '}
              <span className="text-zinc-500">selected</span>
            </div>
            <button
              type="button"
              onClick={goToReady}
              disabled={!canFindGames}
              className="inline-flex items-center gap-2 rounded-md bg-sky-500 px-5 py-2 text-sm font-medium text-white transition-colors hover:bg-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-500/40 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Find games
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function ListSkeleton() {
  return (
    <div className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: 9 }).map((_, i) => (
        <div
          key={i}
          className="flex items-center gap-3 rounded-lg border border-zinc-800 bg-zinc-900/40 p-3"
        >
          <div className="h-12 w-12 animate-pulse rounded-md bg-zinc-800/60" />
          <div className="flex-1 space-y-2">
            <div className="h-3 w-3/4 animate-pulse rounded bg-zinc-800/60" />
            <div className="h-3 w-1/3 animate-pulse rounded bg-zinc-800/40" />
          </div>
        </div>
      ))}
    </div>
  );
}

function InlinePanel({
  tone,
  title,
  body,
  icon,
  action,
}: {
  tone: 'neutral' | 'error';
  title: string;
  body: string;
  icon?: React.ReactNode;
  action?: { label: string; href?: string; onClick?: () => void };
}) {
  const classes =
    tone === 'error'
      ? 'border-red-900/50 bg-red-950/20'
      : 'border-zinc-800 bg-zinc-900/40';
  return (
    <div className={`mt-8 rounded-xl border p-8 ${classes}`}>
      <div className="flex items-center gap-3">
        {icon && <span className="text-zinc-500">{icon}</span>}
        <h2 className="text-lg font-semibold">{title}</h2>
      </div>
      <p className="mt-2 text-sm text-zinc-400">{body}</p>
      {action && (
        <div className="mt-5">
          {action.href ? (
            <Link
              href={action.href}
              className="inline-flex items-center gap-2 rounded-md bg-sky-500 px-4 py-2 text-sm font-medium text-white hover:bg-sky-400"
            >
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
      )}
    </div>
  );
}

function ErrorPanel({ error, refetch }: { error: Error; refetch: () => void }) {
  if (error instanceof ApiError && error.code === 'UNAUTHORIZED') {
    return (
      <InlinePanel
        tone="error"
        icon={<LogIn className="h-5 w-5" aria-hidden="true" />}
        title="Sign in to see your friends"
        body="Your session has expired or was never established."
        action={{ label: 'Sign in with Steam', href: '/api/auth/signin' }}
      />
    );
  }
  const title =
    error instanceof ApiError && error.code === 'INVALID_API_KEY'
      ? 'Steam rejected your API key'
      : error instanceof ApiError && error.code === 'RATE_LIMITED'
        ? 'Rate-limited by Steam'
        : 'Could not load your friends';
  return (
    <div className="mt-8 rounded-xl border border-red-900/50 bg-red-950/20 p-8">
      <div className="flex items-center gap-3">
        <AlertCircle className="h-5 w-5 text-red-400" aria-hidden="true" />
        <h2 className="text-lg font-semibold">{title}</h2>
      </div>
      <p className="mt-2 text-sm text-zinc-300">{error.message}</p>
      <button
        type="button"
        onClick={refetch}
        className="mt-4 rounded-md bg-sky-500 px-4 py-2 text-sm font-medium text-white hover:bg-sky-400"
      >
        Try again
      </button>
    </div>
  );
}
