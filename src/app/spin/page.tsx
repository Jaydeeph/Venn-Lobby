'use client';

import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, LogOut, Settings2, Users } from 'lucide-react';
import { ApiError, apiFetch, MissingKeyError, readJsonOrError } from '@/lib/api-client';
import { useApiKeyHydrated, useApiKeyStore } from '@/stores/api-key';
import {
  useSpinSelectionStore,
  useSpinSelectionHydrated,
} from '@/stores/spin-selection';
import { SpinSelector } from '@/components/SpinSelector';
import { SpinTheWheel } from '@/components/SpinTheWheel';
import {
  GridSkeleton,
  NoKeyPanel,
  PrivateLibraryPanel,
  EmptyLibraryPanel,
  ErrorPanel,
} from '@/components/LibraryStates';
import type { GameCardData } from '@/components/GameCard';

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

export default function SpinPage() {
  const apiKeyHydrated = useApiKeyHydrated();
  const selectionHydrated = useSpinSelectionHydrated();
  const apiKey = useApiKeyStore((s) => s.apiKey);
  const hasKey = apiKeyHydrated && Boolean(apiKey);

  const selected = useSpinSelectionStore((s) => s.selected);
  const toggle = useSpinSelectionStore((s) => s.toggle);
  const setMany = useSpinSelectionStore((s) => s.setMany);
  const clear = useSpinSelectionStore((s) => s.clear);

  const [pickedAppId, setPickedAppId] = useState<number | null>(null);
  const wheelRef = useRef<HTMLDivElement>(null);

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

  const games = useMemo(() => query.data?.games ?? [], [query.data]);

  const ownedAppIds = useMemo(() => new Set(games.map((g) => g.appId)), [games]);

  // Prune persisted appIds the user no longer owns. Runs only after both
  // the library has loaded *and* the selection store has hydrated.
  useEffect(() => {
    if (!selectionHydrated || games.length === 0) return;
    let dirty = false;
    const next = new Set<number>();
    for (const id of selected) {
      if (ownedAppIds.has(id)) next.add(id);
      else dirty = true;
    }
    if (dirty) useSpinSelectionStore.setState({ selected: next });
  }, [selected, ownedAppIds, selectionHydrated, games.length]);

  const spinnable = useMemo(
    () =>
      games
        .filter((g) => selected.has(g.appId))
        .map((g) => ({
          appId: g.appId,
          name: g.name,
          headerImageUrl: g.iconUrl,
          matchPercent: 1,
        })),
    [games, selected],
  );

  const handleSpin = () => {
    setPickedAppId(null);
    requestAnimationFrame(() => {
      wheelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  };

  const handlePick = (appId: number | null) => {
    setPickedAppId(appId);
  };

  const handleToggle = (appId: number) => {
    setPickedAppId(null);
    toggle(appId);
  };

  const handleSelectMany = (ids: number[]) => {
    setPickedAppId(null);
    setMany(ids);
  };

  const handleClear = () => {
    setPickedAppId(null);
    clear();
  };

  return (
    <div className="flex-1 bg-zinc-950 text-zinc-50">
      <div className="mx-auto max-w-6xl px-6 py-10">
        <Header user={query.data?.user ?? null} />

        {!apiKeyHydrated || !selectionHydrated ? (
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
            <SpinSelector
              games={games}
              selected={selected}
              onToggle={handleToggle}
              onSelectMany={handleSelectMany}
              onClear={handleClear}
              onSpin={handleSpin}
            />

            <div ref={wheelRef}>
              {spinnable.length >= 2 && (
                <SpinTheWheel
                  items={spinnable}
                  pickedAppId={pickedAppId}
                  onPick={handlePick}
                  weighting="uniform"
                />
              )}
            </div>

            {pickedAppId !== null && (
              <div className="mt-4 flex justify-center">
                <a
                  href={`steam://run/${pickedAppId}`}
                  className="inline-flex items-center gap-2 rounded-md bg-emerald-500 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-400"
                >
                  Launch on Steam
                </a>
              </div>
            )}
          </>
        ) : null}
      </div>
    </div>
  );
}

function Header({
  user,
}: {
  user: { displayName: string | null } | null;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4">
      <div>
        <Link
          href="/library"
          className="inline-flex items-center gap-1 text-xs uppercase tracking-widest text-sky-400 hover:underline"
        >
          <ArrowLeft className="h-3 w-3" aria-hidden="true" />
          Library
        </Link>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">Spin to decide</h1>
        {user?.displayName && (
          <p className="mt-1 text-sm text-zinc-400">
            Pick a shortlist from <span className="text-zinc-200">{user.displayName}</span>&apos;s
            library, then let the wheel choose.
          </p>
        )}
      </div>
      <div className="flex items-center gap-4">
        <Link
          href="/squad"
          className="inline-flex items-center gap-1.5 rounded-md border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-sm text-zinc-200 hover:bg-zinc-800"
        >
          <Users className="h-4 w-4" aria-hidden="true" />
          Pick squad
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
