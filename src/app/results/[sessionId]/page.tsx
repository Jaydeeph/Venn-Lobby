import type { Metadata } from 'next';
import Image from 'next/image';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AlertCircle, ChevronLeft } from 'lucide-react';
import { GameCard } from '@/components/GameCard';
import { getSquadSession } from '@/lib/sessions';

interface Props {
  params: Promise<{ sessionId: string }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { sessionId } = await params;
  const row = await getSquadSession(sessionId);

  if (!row) {
    return { title: 'Session not found — VennLobby' };
  }

  const result = row.results;
  const top = result?.recommendations?.[0];
  const squadName =
    result?.members
      .filter((m) => !m.isYou)
      .map((m) => m.displayName ?? m.steamId)
      .slice(0, 2)
      .join(', ') ?? 'your friends';

  const title = top
    ? `${top.name ?? 'A game'} — ${top.matchPercent}% match for your squad`
    : `Squad picks with ${squadName}`;

  const description = top
    ? `Top pick: ${top.name}. ${top.why}`
    : 'Find games your Steam squad will actually agree on.';

  const imageUrl = top?.headerImageUrl ?? undefined;

  return {
    title: `${title} · VennLobby`,
    description,
    openGraph: {
      title,
      description,
      type: 'website',
      images: imageUrl ? [{ url: imageUrl }] : undefined,
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      images: imageUrl ? [imageUrl] : undefined,
    },
  };
}

export default async function ResultsPage({ params }: Props) {
  const { sessionId } = await params;
  const row = await getSquadSession(sessionId);

  if (!row) notFound();

  const result = row.results;
  if (!result) notFound();

  const createdLabel = row.createdAt.toISOString().slice(0, 10);

  return (
    <div className="flex-1 bg-zinc-950 text-zinc-50">
      <div className="mx-auto max-w-6xl px-6 py-10">
        <Link
          href="/squad"
          className="inline-flex items-center gap-1 text-sm text-zinc-400 hover:text-zinc-200"
        >
          <ChevronLeft className="h-4 w-4" aria-hidden="true" /> Start your own squad
        </Link>

        <h1 className="mt-4 text-3xl font-semibold tracking-tight">Squad picks</h1>
        <p className="mt-2 text-zinc-400">
          Shared snapshot from {createdLabel}. Games your squad has in common, ranked by group fit.
        </p>

        <section className="mt-8">
          <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-500">Squad</h2>
          <ul className="mt-3 flex flex-wrap gap-3">
            {result.members.map((m) => (
              <li
                key={m.steamId}
                className="flex items-center gap-3 rounded-lg border border-zinc-800 bg-zinc-900/40 px-3 py-2"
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
                  <div className="text-sm font-medium text-zinc-100">
                    {m.displayName ?? m.steamId}
                  </div>
                  <div className="text-xs text-zinc-500">
                    {m.libraryAccessible
                      ? `${m.gameCount.toLocaleString()} games`
                      : 'library unavailable'}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </section>

        {result.warnings.length > 0 && (
          <section className="mt-6 rounded-lg border border-amber-900/40 bg-amber-950/10 p-4">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-amber-200">
              <AlertCircle className="h-4 w-4" aria-hidden="true" /> Not every library was available
            </h3>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-amber-100/80">
              {result.warnings.map((w, i) => (
                <li key={i}>{w}</li>
              ))}
            </ul>
          </section>
        )}

        {result.recommendations.length > 0 && (
          <section className="mt-8">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-500">
              Top recommendations
            </h2>
            <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
              {result.recommendations.map((g, i) => (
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
                    why: g.why,
                  }}
                />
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
      </div>
    </div>
  );
}
