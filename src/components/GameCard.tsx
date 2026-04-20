import Image from 'next/image';

export interface GameCardCategory {
  id: number;
  description: string;
}

export interface GameCardData {
  appId: number;
  name: string | null;
  iconUrl: string | null;
  playtimeForever: number;
  playtime2Weeks: number;
  categories?: GameCardCategory[];
  isFree?: boolean;
  matchPercent?: number;
  why?: string;
}

interface Props {
  game: GameCardData;
  priority?: boolean;
}

const MULTIPLAYER_CATEGORY_LABELS: Record<number, string> = {
  1: 'Multi',
  9: 'Co-op',
  27: 'Cross',
  36: 'PvP',
  37: 'Local PvP',
  38: 'Online Co-op',
  39: 'Local Co-op',
  49: 'PvP',
};

export function GameCard({ game, priority = false }: Props) {
  const hours = game.playtimeForever / 60;
  const recent = game.playtime2Weeks > 0;

  const badges = game.categories
    ? dedupeBadges(
        game.categories
          .map((c) => MULTIPLAYER_CATEGORY_LABELS[c.id])
          .filter((label): label is string => Boolean(label)),
      )
    : [];

  return (
    <a
      href={`steam://run/${game.appId}`}
      className="group block overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900/40 transition-colors hover:border-zinc-700 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-500/40"
      title={`Launch ${game.name ?? 'game'} in Steam`}
    >
      <div className="relative aspect-[460/215] bg-zinc-900">
        {game.iconUrl ? (
          <Image
            src={game.iconUrl}
            alt=""
            fill
            sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 25vw"
            priority={priority}
            className="object-cover transition-transform group-hover:scale-[1.02]"
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center text-xs text-zinc-600">
            {game.appId}
          </div>
        )}
        {recent && (
          <span className="absolute right-2 top-2 rounded-full bg-emerald-500/90 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white">
            Recent
          </span>
        )}
        {game.isFree && (
          <span className="absolute left-2 top-2 rounded-full bg-sky-500/90 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white">
            Free
          </span>
        )}
      </div>
      {typeof game.matchPercent === 'number' && (
        <div className="bg-sky-900/60 px-3 py-1.5 text-xs font-semibold text-sky-100">
          {game.matchPercent}% match
        </div>
      )}
      <div className="p-3">
        <h3 className="line-clamp-2 text-sm font-medium text-zinc-100" title={game.name ?? undefined}>
          {game.name ?? `Unknown (${game.appId})`}
        </h3>
        {game.playtimeForever > 0 && (
          <p className="mt-1 text-xs text-zinc-500">{formatPlaytime(hours)}</p>
        )}
        {game.why && (
          <p className="mt-1 line-clamp-2 text-xs italic text-zinc-400" title={game.why}>
            {game.why}
          </p>
        )}
        {badges.length > 0 && (
          <ul className="mt-2 flex flex-wrap gap-1">
            {badges.map((b) => (
              <li
                key={b}
                className="rounded border border-zinc-700 bg-zinc-800/60 px-1.5 py-0.5 text-[10px] font-medium text-zinc-300"
              >
                {b}
              </li>
            ))}
          </ul>
        )}
      </div>
    </a>
  );
}

function dedupeBadges(labels: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const l of labels) {
    if (!seen.has(l)) {
      seen.add(l);
      out.push(l);
    }
  }
  return out;
}

function formatPlaytime(hours: number): string {
  if (hours < 1) return 'Less than an hour';
  if (hours < 10) return `${hours.toFixed(1)} hours`;
  return `${Math.round(hours)} hours`;
}
