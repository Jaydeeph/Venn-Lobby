import Image from 'next/image';

export interface GameCardData {
  appId: number;
  name: string | null;
  iconUrl: string | null;
  playtimeForever: number;
  playtime2Weeks: number;
}

interface Props {
  game: GameCardData;
  priority?: boolean;
}

export function GameCard({ game, priority = false }: Props) {
  const hours = game.playtimeForever / 60;
  const recent = game.playtime2Weeks > 0;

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
      </div>
      <div className="p-3">
        <h3 className="line-clamp-2 text-sm font-medium text-zinc-100" title={game.name ?? undefined}>
          {game.name ?? `Unknown (${game.appId})`}
        </h3>
        <p className="mt-1 text-xs text-zinc-500">{formatPlaytime(hours)}</p>
      </div>
    </a>
  );
}

function formatPlaytime(hours: number): string {
  if (hours < 1) return 'Less than an hour';
  if (hours < 10) return `${hours.toFixed(1)} hours`;
  return `${Math.round(hours)} hours`;
}
