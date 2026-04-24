'use client';

import { Dices, RotateCcw } from 'lucide-react';
import { weightedPick } from '@/lib/weighted-pick';

export interface SpinnableGame {
  appId: number;
  name: string | null;
  headerImageUrl: string | null;
  matchPercent: number;
}

interface Props {
  items: SpinnableGame[];
  pickedAppId: number | null;
  onPick: (appId: number | null) => void;
}

export function SpinTheWheel({ items, pickedAppId, onPick }: Props) {
  const pickedGame =
    pickedAppId !== null ? items.find((g) => g.appId === pickedAppId) ?? null : null;

  if (items.length === 0) return null;

  const handleSpin = () => {
    const chosen = weightedPick(items, (g) => Math.max(1, g.matchPercent));
    onPick(chosen ? chosen.appId : null);
  };

  const handleReset = () => onPick(null);

  return (
    <section className="mt-6 rounded-lg border border-zinc-800 bg-zinc-900/40 p-4">
      <div className="flex items-baseline justify-between">
        <h3 className="text-sm font-semibold text-zinc-200">Spin the wheel</h3>
        <p className="text-xs text-zinc-500">
          Weighted by match score · {items.length} game{items.length === 1 ? '' : 's'} eligible
        </p>
      </div>

      {pickedGame ? (
        <div className="mt-3 flex items-center justify-between gap-4 rounded-md border border-sky-900/50 bg-sky-950/30 p-3">
          <div className="min-w-0">
            <p className="text-xs uppercase tracking-wide text-sky-300/70">The wheel says…</p>
            <p className="mt-1 truncate text-lg font-semibold text-sky-100">
              {pickedGame.name ?? `App ${pickedGame.appId}`}
            </p>
            <p className="text-xs text-sky-300/80">
              {Math.round(pickedGame.matchPercent)}% group match
            </p>
          </div>
          <button
            type="button"
            onClick={handleReset}
            className="shrink-0 inline-flex items-center gap-1.5 rounded-md border border-sky-800/70 bg-sky-900/30 px-3 py-2 text-xs font-semibold text-sky-100 hover:bg-sky-900/50"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> Spin again
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={handleSpin}
          className="mt-3 inline-flex items-center gap-2 rounded-md bg-sky-500 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-400"
        >
          <Dices className="h-4 w-4" aria-hidden="true" /> Spin the wheel
        </button>
      )}
    </section>
  );
}
