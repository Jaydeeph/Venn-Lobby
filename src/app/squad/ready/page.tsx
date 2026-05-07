'use client';

import Link from 'next/link';
import Image from 'next/image';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useMutation, useQuery } from '@tanstack/react-query';
import { AlertCircle, ChevronLeft, Lock, LogIn } from 'lucide-react';
import { ApiError, apiFetch, MissingKeyError, readJsonOrError } from '@/lib/api-client';
import { useApiKeyHydrated, useApiKeyStore } from '@/stores/api-key';
import { useSession } from '@/hooks/use-session';
import { GameCard } from '@/components/GameCard';
import { SpinTheWheel } from '@/components/SpinTheWheel';
import {
  filterRecommendations,
  sortRecommendations,
  type FilterMode,
  type SortOrder,
} from '@/lib/squad-filters';

interface FindGamesResponse {
  members: Array<{
    steamId: string;
    displayName: string | null;
    avatarUrl: string | null;
    isYou: boolean;
    libraryAccessible: boolean;
    gameCount: number;
  }>;
  intersection: Array<{
    appId: number;
    name: string | null;
    iconUrl: string | null;
    totalPlaytime: number;
  }>;
  warnings: string[];
}

interface EnrichedGame {
  appId: number;
  name: string;
  isFree: boolean;
  categories: Array<{ id: number; description: string }>;
  genres: Array<{ id: string; description: string }>;
  headerImageUrl: string | null;
  releaseDate: string | null;
  metacriticScore: number | null;
}

interface EnrichmentResponse {
  enriched: EnrichedGame[];
  cached: number[];
  failed: Array<{ appId: number; reason: string }>;
}

interface RecommendationBreakdown {
  genreCompatibility: number;
  collectivePlaytime: number;
  recencyBonus: number;
  engagementBalance: number;
  noveltyFactor: number;
  qualityFloor: number;
}

interface RecommendedGame {
  appId: number;
  name: string | null;
  headerImageUrl: string | null;
  matchPercent: number;
  breakdown: RecommendationBreakdown;
  why: string;
  categories: Array<{ id: number; description: string }>;
  isFree: boolean;
}

interface RecommendedNearMiss {
  appId: number;
  name: string | null;
  headerImageUrl: string | null;
  missingSteamIds: string[];
  missingDisplayNames: string[];
}

interface DiscoveryBreakdown {
  genreTagFit: number;
  qualityFloor: number;
}

interface DiscoveredGame {
  appId: number;
  name: string | null;
  headerImageUrl: string | null;
  matchPercent: number;
  breakdown: DiscoveryBreakdown;
  categories: Array<{ id: number; description: string }>;
  isFree: boolean;
}

interface RecommendResponse {
  members: FindGamesResponse['members'];
  recommendations: RecommendedGame[];
  nearMisses: RecommendedNearMiss[];
  discovery: DiscoveredGame[];
  warnings: string[];
}

interface SliderWeights {
  genreCompatibility: number;
  collectivePlaytime: number;
  recencyBonus: number;
  engagementBalance: number;
  noveltyFactor: number;
  qualityFloor: number;
}

function weightsForFamiliarity(slider: number): SliderWeights {
  const s = Math.max(0, Math.min(1, slider));
  const delta = (s - 0.5) * 0.15;
  return {
    genreCompatibility: 0.35,
    collectivePlaytime: 0.15 - delta * 0.5,
    recencyBonus: 0.10 - delta * 0.5,
    engagementBalance: 0.10,
    noveltyFactor: 0.20 + delta,
    qualityFloor: 0.10,
  };
}

function familiarityLabel(slider: number): string {
  if (slider < 0.3) return 'More familiar';
  if (slider > 0.7) return 'More fresh';
  return 'Balanced';
}

export default function SquadReadyPage() {
  const searchParams = useSearchParams();
  const hydrated = useApiKeyHydrated();
  const apiKey = useApiKeyStore((s) => s.apiKey);
  const session = useSession();
  const user = session.data?.user ?? null;

  const friendIds = useMemo(() => {
    const raw = searchParams.get('ids') ?? '';
    return raw
      .split(',')
      .map((s) => s.trim())
      .filter((s) => /^7656\d{13}$/.test(s));
  }, [searchParams]);

  const [familiarity, setFamiliarity] = useState(0.5);
  const [debouncedFamiliarity, setDebouncedFamiliarity] = useState(0.5);

  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [unplayedOnly, setUnplayedOnly] = useState(false);
  const [sortOrder, setSortOrder] = useState<SortOrder>('match');
  const [pickedAppId, setPickedAppId] = useState<number | null>(null);

  useEffect(() => {
    const handle = setTimeout(() => {
      setDebouncedFamiliarity(familiarity);
    }, 300);
    return () => clearTimeout(handle);
  }, [familiarity]);

  const enabled = hydrated && Boolean(apiKey) && Boolean(user) && friendIds.length >= 1;

  const query = useQuery<FindGamesResponse, Error>({
    queryKey: ['squad', 'find-games', friendIds.join(',')],
    enabled,
    retry: false,
    queryFn: async () => {
      try {
        const res = await apiFetch('/api/squad/find-games', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ friendSteamIds: friendIds }),
        });
        return await readJsonOrError<FindGamesResponse>(res);
      } catch (err) {
        if (err instanceof MissingKeyError) throw new ApiError(err.message, 'MISSING_API_KEY', 401);
        throw err;
      }
    },
  });

  const intersectionAppIds = useMemo(
    () => (query.data?.intersection ?? []).map((g) => g.appId).slice(0, 25),
    [query.data],
  );

  const enrichment = useQuery<EnrichmentResponse, Error>({
    queryKey: ['enrich', 'batch', intersectionAppIds.join(',')],
    enabled: intersectionAppIds.length > 0,
    retry: false,
    queryFn: async () => {
      const res = await fetch('/api/enrich/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ appIds: intersectionAppIds }),
      });
      return await readJsonOrError<EnrichmentResponse>(res);
    },
  });

  const recommend = useQuery<RecommendResponse, Error>({
    queryKey: ['recommend', friendIds.join(','), debouncedFamiliarity],
    enabled: hydrated && Boolean(user) && friendIds.length >= 1,
    retry: false,
    queryFn: async () => {
      const res = await fetch('/api/recommend', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          friendSteamIds: friendIds,
          weights: weightsForFamiliarity(debouncedFamiliarity),
        }),
      });
      return await readJsonOrError<RecommendResponse>(res);
    },
  });

  useEffect(() => {
    setPickedAppId(null);
  }, [filterMode, unplayedOnly, sortOrder, recommend.data]);

  const shareMutation = useMutation<{ sessionId: string }, Error, void>({
    mutationFn: async () => {
      const res = await fetch('/api/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          friendSteamIds: friendIds,
          weights: weightsForFamiliarity(debouncedFamiliarity),
        }),
      });
      const body = (await res.json()) as { sessionId?: string; error?: string };
      if (!res.ok || !body.sessionId) {
        throw new Error(body.error ?? `Failed with ${res.status}`);
      }
      return { sessionId: body.sessionId };
    },
  });

  const lastSubmittedRef = useRef<{
    data: RecommendResponse;
    familiarity: number;
  } | null>(null);

  useEffect(() => {
    if (
      recommend.isSuccess &&
      recommend.data &&
      recommend.data.recommendations.length > 0 &&
      !shareMutation.isPending &&
      (lastSubmittedRef.current?.data !== recommend.data ||
        lastSubmittedRef.current?.familiarity !== debouncedFamiliarity)
    ) {
      lastSubmittedRef.current = {
        data: recommend.data,
        familiarity: debouncedFamiliarity,
      };
      shareMutation.mutate();
    }
    // shareMutation object is intentionally excluded: its ref is unstable across
    // React Query observer transitions (useSyncExternalStore backing). We track
    // the stable primitives (.isPending, .mutate) and use lastSubmittedRef to
    // prevent re-firing on the pending→success transition.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    recommend.isSuccess,
    recommend.data,
    debouncedFamiliarity,
    shareMutation.isPending,
    shareMutation.mutate,
  ]);

  const categoriesByAppId = useMemo(() => {
    const map = new Map<number, Array<{ id: number; description: string }>>();
    if (!enrichment.data) return map;
    for (const g of enrichment.data.enriched) {
      map.set(g.appId, g.categories);
    }
    return map;
  }, [enrichment.data]);

  const isFreeByAppId = useMemo(() => {
    const map = new Map<number, boolean>();
    if (!enrichment.data) return map;
    for (const g of enrichment.data.enriched) {
      map.set(g.appId, g.isFree);
    }
    return map;
  }, [enrichment.data]);

  return (
    <div className="flex-1 bg-zinc-950 text-zinc-50">
      <div className="mx-auto max-w-6xl px-6 py-10">
        <Link
          href="/squad"
          className="inline-flex items-center gap-1 text-sm text-zinc-400 hover:text-zinc-200"
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" /> Back to squad picker
        </Link>

        <h1 className="mt-4 text-3xl font-semibold tracking-tight">Squad picks</h1>
        <p className="mt-2 text-zinc-400">
          Games your squad owns, ranked by group fit.
        </p>

        {friendIds.length === 0 ? (
          <EmptyIdsPanel />
        ) : !hydrated ? null : !apiKey ? (
          <MissingKeyPanel />
        ) : !user ? (
          <NotSignedInPanel />
        ) : query.isLoading ? (
          <LoadingState />
        ) : query.isError ? (
          <ErrorPanel error={query.error} refetch={() => query.refetch()} />
        ) : query.data ? (
          <Results
            data={query.data}
            categoriesByAppId={categoriesByAppId}
            isFreeByAppId={isFreeByAppId}
            recommendation={recommend.data ?? null}
            shareUrl={
              shareMutation.data
                ? `/results/${shareMutation.data.sessionId}`
                : null
            }
            familiarity={familiarity}
            onFamiliarityChange={setFamiliarity}
            filterMode={filterMode}
            onFilterModeChange={setFilterMode}
            unplayedOnly={unplayedOnly}
            onUnplayedOnlyChange={setUnplayedOnly}
            sortOrder={sortOrder}
            onSortOrderChange={setSortOrder}
            pickedAppId={pickedAppId}
            onPickedAppIdChange={setPickedAppId}
            onRetry={() => {
              recommend.refetch();
            }}
            recommendError={recommend.error ?? null}
          />
        ) : null}
      </div>
    </div>
  );
}

function Results({
  data,
  categoriesByAppId,
  isFreeByAppId,
  recommendation,
  shareUrl,
  familiarity,
  onFamiliarityChange,
  filterMode,
  onFilterModeChange,
  unplayedOnly,
  onUnplayedOnlyChange,
  sortOrder,
  onSortOrderChange,
  pickedAppId,
  onPickedAppIdChange,
  onRetry,
  recommendError,
}: {
  data: FindGamesResponse;
  categoriesByAppId: Map<number, Array<{ id: number; description: string }>>;
  isFreeByAppId: Map<number, boolean>;
  recommendation: RecommendResponse | null;
  shareUrl: string | null;
  familiarity: number;
  onFamiliarityChange: (value: number) => void;
  filterMode: FilterMode;
  onFilterModeChange: (m: FilterMode) => void;
  unplayedOnly: boolean;
  onUnplayedOnlyChange: (v: boolean) => void;
  sortOrder: SortOrder;
  onSortOrderChange: (s: SortOrder) => void;
  pickedAppId: number | null;
  onPickedAppIdChange: (appId: number | null) => void;
  onRetry: () => void;
  recommendError: Error | null;
}) {
  const accessibleCount = data.members.filter((m) => m.libraryAccessible).length;

  return (
    <>
      <section className="mt-8">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-500">Squad</h2>
        <ul className="mt-3 flex flex-wrap gap-3">
          {data.members.map((m) => (
            <li
              key={m.steamId}
              className={`flex items-center gap-3 rounded-lg border px-3 py-2 ${
                m.libraryAccessible
                  ? 'border-zinc-800 bg-zinc-900/40'
                  : 'border-amber-900/50 bg-amber-950/20'
              }`}
            >
              <div className="relative h-10 w-10 shrink-0 overflow-hidden rounded-md bg-zinc-900">
                {m.avatarUrl ? (
                  <Image src={m.avatarUrl} alt="" fill sizes="40px" className="object-cover" />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-xs text-zinc-600">
                    ?
                  </div>
                )}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-sm">
                  <span className="truncate font-medium text-zinc-100">
                    {m.displayName ?? m.steamId}
                  </span>
                  {m.isYou && <span className="text-xs text-sky-400">you</span>}
                  {!m.libraryAccessible && (
                    <Lock className="h-3 w-3 text-amber-400" aria-label="Library not readable" />
                  )}
                </div>
                <div className="text-xs text-zinc-500">
                  {m.libraryAccessible
                    ? `${m.gameCount.toLocaleString()} games`
                    : 'library private'}
                </div>
              </div>
            </li>
          ))}
        </ul>
      </section>

      <section className="mt-6 rounded-lg border border-zinc-800 bg-zinc-900/40 p-4">
        <div className="flex items-baseline justify-between">
          <h3 className="text-sm font-semibold text-zinc-200">Balance of picks</h3>
          <span className="text-xs text-zinc-400">{familiarityLabel(familiarity)}</span>
        </div>
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={familiarity}
          onChange={(e) => onFamiliarityChange(Number(e.currentTarget.value))}
          className="mt-3 w-full accent-sky-500"
          aria-label="Familiarity: more familiar ← → more fresh"
        />
        <div className="mt-1 flex justify-between text-[10px] uppercase tracking-wide text-zinc-500">
          <span>More familiar</span>
          <span>More fresh</span>
        </div>
      </section>

      {shareUrl && (
        <section className="mt-6 rounded-lg border border-sky-900/50 bg-sky-950/30 p-4">
          <h3 className="text-sm font-semibold text-sky-200">Share this lineup</h3>
          <p className="mt-1 text-xs text-sky-300/70">
            Anyone with this link can see the squad picks — no sign-in needed. Expires in 30 days.
          </p>
          <ShareLink href={shareUrl} />
        </section>
      )}

      {recommendError ? (
        <RecommendationsError error={recommendError} onRetry={onRetry} />
      ) : recommendation === null ? (
        <RecommendationsSkeleton />
      ) : recommendation.recommendations.length > 0 ? (
        <section className="mt-8">
          <div className="flex items-baseline justify-between">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-500">
              Top recommendations
            </h2>
            <p className="text-xs text-zinc-600">
              {filterMode === 'all' && !unplayedOnly && sortOrder === 'match'
                ? 'Ranked by group match score'
                : 'Filtered'}
            </p>
          </div>

          <FilterBar
            filterMode={filterMode}
            onFilterModeChange={onFilterModeChange}
            unplayedOnly={unplayedOnly}
            onUnplayedOnlyChange={onUnplayedOnlyChange}
            sortOrder={sortOrder}
            onSortOrderChange={onSortOrderChange}
          />

          {(() => {
            const filtered = sortRecommendations(
              filterRecommendations(recommendation.recommendations, {
                mode: filterMode,
                unplayedOnly,
              }),
              sortOrder,
            );
            if (filtered.length === 0) {
              return (
                <p className="mt-4 rounded-lg border border-zinc-800 bg-zinc-900/40 p-4 text-sm text-zinc-400">
                  No games match these filters. Try widening your selection.
                </p>
              );
            }
            return (
              <>
                <SpinTheWheel
                  items={filtered.map((g) => ({
                    appId: g.appId,
                    name: g.name,
                    headerImageUrl: g.headerImageUrl,
                    matchPercent: g.matchPercent,
                  }))}
                  pickedAppId={pickedAppId}
                  onPick={onPickedAppIdChange}
                  weighting="match"
                />
                <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
                  {filtered.map((g, i) => (
                    <div
                      key={g.appId}
                      className={
                        pickedAppId === g.appId
                          ? 'rounded-lg ring-2 ring-sky-400 ring-offset-2 ring-offset-zinc-950 transition-shadow'
                          : undefined
                      }
                    >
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
                    </div>
                  ))}
                </div>
              </>
            );
          })()}
        </section>
      ) : null}

      {recommendation !== null &&
        recommendation.discovery &&
        recommendation.discovery.length > 0 && (
          <section className="mt-10">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-500">
              Games to try together
            </h2>
            <p className="mt-1 text-xs text-zinc-600">
              Nobody in the squad owns these yet — picked to fit your collective taste
            </p>
            <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
              {recommendation.discovery.map((g, i) => (
                <GameCard
                  key={g.appId}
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
              ))}
            </div>
          </section>
        )}

      {recommendation !== null && recommendation.nearMisses.length > 0 && (
        <section className="mt-10">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-500">
            Near misses
          </h2>
          <p className="mt-1 text-xs text-zinc-600">
            Games most of the squad owns — see who&apos;s missing below each card
          </p>
          <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
            {recommendation.nearMisses.map((nm, i) => (
              <div
                key={nm.appId}
                className="overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900/40"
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
              </div>
            ))}
          </div>
        </section>
      )}

      {data.warnings.length > 0 && (
        <section className="mt-6 rounded-lg border border-amber-900/40 bg-amber-950/10 p-4">
          <h3 className="flex items-center gap-2 text-sm font-semibold text-amber-200">
            <AlertCircle className="h-4 w-4" aria-hidden="true" /> Couldn&apos;t include everyone
          </h3>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-amber-100/80">
            {data.warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </section>
      )}

      <section className="mt-10">
        <div className="flex items-baseline justify-between">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-500">
            Games in common
          </h2>
          <p className="text-xs text-zinc-600">
            {data.intersection.length} game{data.intersection.length === 1 ? '' : 's'} · based on{' '}
            {accessibleCount} librar{accessibleCount === 1 ? 'y' : 'ies'}
          </p>
        </div>

        {accessibleCount < 2 ? (
          <EmptyAccessible />
        ) : data.intersection.length === 0 ? (
          <EmptyIntersection />
        ) : (
          <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
            {data.intersection.map((g, i) => (
              <GameCard
                key={g.appId}
                priority={i < 4}
                game={{
                  appId: g.appId,
                  name: g.name,
                  iconUrl: g.iconUrl,
                  playtimeForever: g.totalPlaytime,
                  playtime2Weeks: 0,
                  categories: categoriesByAppId.get(g.appId),
                  isFree: isFreeByAppId.get(g.appId) ?? false,
                }}
              />
            ))}
          </div>
        )}
      </section>
    </>
  );
}

function EmptyIdsPanel() {
  return (
    <div className="mt-10 rounded-xl border border-zinc-800 bg-zinc-900/40 p-8">
      <h2 className="text-lg font-semibold">No squad selected</h2>
      <p className="mt-2 text-sm text-zinc-400">
        Go back to the squad picker and choose at least one friend.
      </p>
      <Link
        href="/squad"
        className="mt-5 inline-flex items-center gap-2 rounded-md bg-sky-500 px-4 py-2 text-sm font-medium text-white hover:bg-sky-400"
      >
        Pick your squad
      </Link>
    </div>
  );
}

function MissingKeyPanel() {
  return (
    <div className="mt-10 rounded-xl border border-zinc-800 bg-zinc-900/40 p-8">
      <h2 className="text-lg font-semibold">Add your Steam API key first</h2>
      <p className="mt-2 text-sm text-zinc-400">It stays in your browser.</p>
      <Link
        href="/"
        className="mt-5 inline-flex items-center gap-2 rounded-md bg-sky-500 px-4 py-2 text-sm font-medium text-white hover:bg-sky-400"
      >
        Set up API key
      </Link>
    </div>
  );
}

function NotSignedInPanel() {
  return (
    <div className="mt-10 rounded-xl border border-zinc-800 bg-zinc-900/40 p-8">
      <h2 className="text-lg font-semibold">Sign in with Steam first</h2>
      <p className="mt-2 text-sm text-zinc-400">Finding squad games requires a session.</p>
      <Link
        href="/api/auth/signin"
        className="mt-5 inline-flex items-center gap-2 rounded-md bg-sky-500 px-4 py-2 text-sm font-medium text-white hover:bg-sky-400"
      >
        <LogIn className="h-4 w-4" aria-hidden="true" />
        Sign in with Steam
      </Link>
    </div>
  );
}

function LoadingState() {
  return (
    <div className="mt-8">
      <p className="text-sm text-zinc-400">Fetching libraries from Steam…</p>
      <div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
        {Array.from({ length: 8 }).map((_, i) => (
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
    </div>
  );
}

function EmptyIntersection() {
  return (
    <div className="mt-6 rounded-lg border border-zinc-800 bg-zinc-900/40 p-8 text-center">
      <h3 className="text-lg font-semibold">No games in common</h3>
      <p className="mt-2 text-sm text-zinc-400">
        Nobody in the squad owns the same games yet. Try a smaller squad, or add someone with a
        broader library.
      </p>
    </div>
  );
}

function EmptyAccessible() {
  return (
    <div className="mt-6 rounded-lg border border-amber-900/40 bg-amber-950/10 p-8">
      <h3 className="text-lg font-semibold">Not enough readable libraries</h3>
      <p className="mt-2 text-sm text-amber-100/80">
        Matching needs at least 2 members with public game details. Ask the others to make their
        Steam game details public.
      </p>
    </div>
  );
}

function ErrorPanel({ error, refetch }: { error: Error; refetch: () => void }) {
  let title = 'Something went wrong';
  let body = error.message;

  if (error instanceof ApiError) {
    if (error.code === 'UNAUTHORIZED') {
      title = 'Your session expired';
      body = 'Sign in with Steam again.';
    } else if (error.code === 'INVALID_API_KEY') {
      title = 'Steam rejected your API key';
      body = 'Replace it in Settings.';
    } else if (error.code === 'RATE_LIMITED') {
      title = 'Rate-limited by Steam';
      body = 'Wait a minute and try again.';
    } else if (error.code === 'TOO_FEW_FRIENDS' || error.code === 'TOO_MANY_FRIENDS') {
      title = 'Invalid squad size';
      body = error.message;
    }
  }

  return (
    <div className="mt-10 rounded-xl border border-red-900/50 bg-red-950/20 p-8">
      <div className="flex items-center gap-3">
        <AlertCircle className="h-5 w-5 text-red-400" aria-hidden="true" />
        <h2 className="text-lg font-semibold">{title}</h2>
      </div>
      <p className="mt-2 text-sm text-zinc-300">{body}</p>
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

function FilterBar({
  filterMode,
  onFilterModeChange,
  unplayedOnly,
  onUnplayedOnlyChange,
  sortOrder,
  onSortOrderChange,
}: {
  filterMode: FilterMode;
  onFilterModeChange: (m: FilterMode) => void;
  unplayedOnly: boolean;
  onUnplayedOnlyChange: (v: boolean) => void;
  sortOrder: SortOrder;
  onSortOrderChange: (s: SortOrder) => void;
}) {
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
      <div className="flex items-center gap-1 rounded-md border border-zinc-800 bg-zinc-900/60 p-0.5">
        {(['all', 'coop', 'pvp'] as const).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => onFilterModeChange(m)}
            className={`rounded px-2 py-1 font-medium transition-colors ${
              filterMode === m
                ? 'bg-sky-500 text-white'
                : 'text-zinc-300 hover:text-zinc-100'
            }`}
          >
            {m === 'all' ? 'All' : m === 'coop' ? 'Co-op' : 'PvP'}
          </button>
        ))}
      </div>

      <button
        type="button"
        onClick={() => onUnplayedOnlyChange(!unplayedOnly)}
        className={`rounded-md border px-2 py-1 font-medium transition-colors ${
          unplayedOnly
            ? 'border-emerald-700 bg-emerald-900/40 text-emerald-100'
            : 'border-zinc-800 bg-zinc-900/60 text-zinc-300 hover:text-zinc-100'
        }`}
      >
        Unplayed Gems
      </button>

      <div className="ml-auto flex items-center gap-2">
        <label htmlFor="sort-order" className="text-zinc-500">
          Sort
        </label>
        <select
          id="sort-order"
          value={sortOrder}
          onChange={(e) => onSortOrderChange(e.currentTarget.value as SortOrder)}
          className="rounded-md border border-zinc-800 bg-zinc-900/60 px-2 py-1 font-medium text-zinc-200 focus:border-sky-600 focus:outline-none"
        >
          <option value="match">Match score</option>
          <option value="novelty">Novelty</option>
          <option value="alpha">A–Z</option>
        </select>
      </div>
    </div>
  );
}

function ShareLink({ href }: { href: string }) {
  const [copied, setCopied] = useState(false);

  const fullUrl =
    typeof window !== 'undefined' ? `${window.location.origin}${href}` : href;

  const onCopy = async () => {
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard blocked — silent; user can copy manually
    }
  };

  return (
    <div className="mt-3 flex items-center gap-2">
      <input
        readOnly
        value={fullUrl}
        className="min-w-0 flex-1 rounded-md border border-sky-900/60 bg-zinc-950 px-3 py-2 text-xs font-mono text-sky-100 focus:border-sky-600 focus:outline-none"
        onFocus={(e) => e.currentTarget.select()}
      />
      <button
        type="button"
        onClick={onCopy}
        className="shrink-0 rounded-md bg-sky-500 px-3 py-2 text-xs font-semibold text-white hover:bg-sky-400"
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  );
}

function RecommendationsSkeleton() {
  return (
    <section className="mt-8">
      <div className="flex items-baseline justify-between">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-500">
          Top recommendations
        </h2>
        <p className="text-xs text-zinc-600">Ranking shared games…</p>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
        {Array.from({ length: 8 }).map((_, i) => (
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
    </section>
  );
}

function RecommendationsError({
  error,
  onRetry,
}: {
  error: Error;
  onRetry: () => void;
}) {
  let title = 'Could not rank recommendations';
  let body = error.message;
  if (error instanceof ApiError) {
    if (error.code === 'UNAUTHORIZED') {
      title = 'Your session expired';
      body = 'Sign in with Steam again.';
    } else if (error.code === 'TOO_FEW_FRIENDS' || error.code === 'TOO_MANY_FRIENDS') {
      title = 'Squad size changed';
      body = error.message;
    }
  }
  return (
    <section className="mt-8 rounded-lg border border-red-900/50 bg-red-950/20 p-6">
      <div className="flex items-center gap-3">
        <AlertCircle className="h-5 w-5 text-red-400" aria-hidden="true" />
        <h2 className="text-sm font-semibold">{title}</h2>
      </div>
      <p className="mt-2 text-sm text-zinc-300">{body}</p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-4 rounded-md bg-sky-500 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-400"
      >
        Try again
      </button>
    </section>
  );
}
