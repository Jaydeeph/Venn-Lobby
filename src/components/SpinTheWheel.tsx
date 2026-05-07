'use client';

import Image from 'next/image';
import { useEffect, useMemo, useRef, useState } from 'react';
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
  weighting?: 'uniform' | 'match';
}

// Pixel width of each tile (must match the className `w-40`).
const TILE_WIDTH_PX = 160;
const TILE_GAP_PX = 12;
const STRIDE_PX = TILE_WIDTH_PX + TILE_GAP_PX;
// Number of "filler" tiles the reel scrolls through before landing.
const REEL_LENGTH = 30;
const SPIN_DURATION_MS = 2200;

interface ReelSlot {
  key: string;
  game: SpinnableGame;
}

function buildReel(items: SpinnableGame[], chosen: SpinnableGame): ReelSlot[] {
  const slots: ReelSlot[] = [];
  for (let i = 0; i < REEL_LENGTH - 1; i++) {
    const filler = items[Math.floor(Math.random() * items.length)];
    slots.push({ key: `${i}-${filler.appId}`, game: filler });
  }
  slots.push({ key: `final-${chosen.appId}`, game: chosen });
  return slots;
}

export function SpinTheWheel({ items, pickedAppId, onPick, weighting = 'match' }: Props) {
  const [spinning, setSpinning] = useState(false);
  const [reel, setReel] = useState<ReelSlot[] | null>(null);
  const revealTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (revealTimerRef.current !== null) clearTimeout(revealTimerRef.current);
    };
  }, []);

  // If the parent clears the pick (filters changed, or "Spin again"), collapse the reel.
  useEffect(() => {
    if (pickedAppId === null) {
      if (revealTimerRef.current !== null) {
        clearTimeout(revealTimerRef.current);
        revealTimerRef.current = null;
      }
      setReel(null);
      setSpinning(false);
    }
  }, [pickedAppId]);

  const pickedGame = useMemo(
    () =>
      pickedAppId !== null ? items.find((g) => g.appId === pickedAppId) ?? null : null,
    [items, pickedAppId],
  );

  if (items.length === 0) return null;

  const handleSpin = () => {
    const chosen =
      weighting === 'uniform'
        ? weightedPick(items, () => 1)
        : weightedPick(items, (g) => Math.max(1, g.matchPercent));
    if (!chosen) return;
    const nextReel = buildReel(items, chosen);
    setReel(nextReel);
    setSpinning(true);
    revealTimerRef.current = setTimeout(() => {
      setSpinning(false);
      onPick(chosen.appId);
    }, SPIN_DURATION_MS);
  };

  const handleReset = () => {
    if (revealTimerRef.current !== null) {
      clearTimeout(revealTimerRef.current);
      revealTimerRef.current = null;
    }
    setReel(null);
    setSpinning(false);
    onPick(null);
  };

  // Final tile sits at index REEL_LENGTH - 1. Offset = its left edge minus the
  // viewport centre. Viewport width is 3*stride (shown via overflow-hidden + w).
  const finalOffsetPx = (REEL_LENGTH - 1) * STRIDE_PX - STRIDE_PX; // centre of 3-wide viewport

  return (
    <section className="mt-6 rounded-lg border border-zinc-800 bg-zinc-900/40 p-4">
      <div className="flex items-baseline justify-between">
        <h3 className="text-sm font-semibold text-zinc-200">Spin the wheel</h3>
        <p className="text-xs text-zinc-500">
          {weighting === 'uniform' ? 'Random pick' : 'Weighted by match score'} ·{' '}
          {items.length} game{items.length === 1 ? '' : 's'} eligible
        </p>
      </div>

      {reel && (
        <div
          className="relative mt-3 overflow-hidden rounded-md border border-zinc-800 bg-zinc-950"
          style={{ width: STRIDE_PX * 3 - TILE_GAP_PX, height: 108 }}
          aria-hidden="true"
        >
          <div
            className="flex gap-3 p-2"
            style={{
              transform: `translateX(${-finalOffsetPx}px)`,
              transition: spinning
                ? `transform ${SPIN_DURATION_MS}ms cubic-bezier(0.16, 0.84, 0.24, 1)`
                : 'none',
              // Starting position: first tile left-aligned.
              // Use a CSS variable via key change to force the browser to see the
              // "from" state (0) before the "to" state (-finalOffsetPx).
            }}
            ref={(el) => {
              if (!el) return;
              if (spinning) {
                // Force a reflow so the transition kicks in from the 0 baseline.
                el.style.transform = 'translateX(0px)';
                void el.offsetWidth;
                el.style.transform = `translateX(${-finalOffsetPx}px)`;
              }
            }}
          >
            {reel.map((slot) => (
              <div
                key={slot.key}
                className="shrink-0 overflow-hidden rounded-md border border-zinc-800 bg-zinc-900"
                style={{ width: TILE_WIDTH_PX }}
              >
                <div className="relative aspect-[460/215] bg-zinc-900">
                  {slot.game.headerImageUrl ? (
                    <Image
                      src={slot.game.headerImageUrl}
                      alt=""
                      fill
                      sizes="160px"
                      className="object-cover"
                    />
                  ) : null}
                </div>
                <p className="truncate px-2 py-1 text-[11px] font-medium text-zinc-200">
                  {slot.game.name ?? `App ${slot.game.appId}`}
                </p>
              </div>
            ))}
          </div>
          <div
            className="pointer-events-none absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 bg-sky-400/70"
            aria-hidden="true"
          />
        </div>
      )}

      {pickedGame && !spinning ? (
        <div className="mt-3 flex items-center justify-between gap-4 rounded-md border border-sky-900/50 bg-sky-950/30 p-3">
          <div className="min-w-0">
            <p className="text-xs uppercase tracking-wide text-sky-300/70">The wheel says…</p>
            <p className="mt-1 truncate text-lg font-semibold text-sky-100">
              {pickedGame.name ?? `App ${pickedGame.appId}`}
            </p>
            {weighting === 'match' && (
              <p className="text-xs text-sky-300/80">
                {Math.round(pickedGame.matchPercent)}% group match
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={handleReset}
            className="shrink-0 inline-flex items-center gap-1.5 rounded-md border border-sky-800/70 bg-sky-900/30 px-3 py-2 text-xs font-semibold text-sky-100 hover:bg-sky-900/50"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> Spin again
          </button>
        </div>
      ) : !reel ? (
        <button
          type="button"
          onClick={handleSpin}
          className="mt-3 inline-flex items-center gap-2 rounded-md bg-sky-500 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-400"
        >
          <Dices className="h-4 w-4" aria-hidden="true" /> Spin the wheel
        </button>
      ) : null}
    </section>
  );
}
