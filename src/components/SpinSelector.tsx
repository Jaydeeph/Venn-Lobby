'use client';

import { useMemo, useState } from 'react';
import { Search, Trash2, Dices, ListPlus } from 'lucide-react';
import { SelectableGameCard } from './SelectableGameCard';
import type { GameCardData } from './GameCard';
import {
  applyChips,
  applySearch,
  applySort,
  type ChipState,
  type SpinSort,
} from '@/lib/spin-filters';

interface Props {
  games: GameCardData[];
  selected: Set<number>;
  onToggle: (appId: number) => void;
  onSelectMany: (appIds: number[]) => void;
  onClear: () => void;
  onSpin: () => void;
}

const SORTS: ReadonlyArray<{ value: SpinSort; label: string }> = [
  { value: 'most-played', label: 'Most played' },
  { value: 'recently-played', label: 'Recently played' },
  { value: 'alphabetical', label: 'A–Z' },
];

export function SpinSelector({
  games,
  selected,
  onToggle,
  onSelectMany,
  onClear,
  onSpin,
}: Props) {
  const [query, setQuery] = useState('');
  const [chips, setChips] = useState<ChipState>({ recent: false, multiplayer: false, free: false });
  const [sort, setSort] = useState<SpinSort>('most-played');

  const visibleGames = useMemo(
    () => applySort(applyChips(applySearch(games, query), chips), sort),
    [games, query, chips, sort],
  );

  const selectedCount = selected.size;
  const canSpin = selectedCount >= 2;

  const toggleChip = (key: keyof ChipState) => {
    setChips((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleSelectAllVisible = () => {
    onSelectMany(visibleGames.map((g) => g.appId));
  };

  return (
    <>
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <label className="relative flex flex-1 min-w-[200px] items-center">
          <Search className="absolute left-3 h-4 w-4 text-zinc-500" aria-hidden="true" />
          <input
            type="search"
            placeholder="Search your library"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="w-full rounded-md border border-zinc-800 bg-zinc-900/60 py-2 pl-9 pr-3 text-sm text-zinc-100 placeholder-zinc-500 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-500/40"
          />
        </label>
        <ChipButton active={chips.recent} onClick={() => toggleChip('recent')}>
          Recently played
        </ChipButton>
        <ChipButton active={chips.multiplayer} onClick={() => toggleChip('multiplayer')}>
          Multiplayer
        </ChipButton>
        <ChipButton active={chips.free} onClick={() => toggleChip('free')}>
          Free
        </ChipButton>
        <select
          value={sort}
          onChange={(e) => setSort(e.target.value as SpinSort)}
          aria-label="Sort order"
          className="rounded-md border border-zinc-800 bg-zinc-900/60 px-3 py-2 text-sm text-zinc-100 focus:border-sky-600 focus:outline-none focus:ring-2 focus:ring-sky-500/40"
        >
          {SORTS.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>
      </div>

      {visibleGames.length === 0 ? (
        <p className="mb-32 mt-6 rounded-lg border border-zinc-800 bg-zinc-900/40 p-4 text-sm text-zinc-400">
          No games match these filters.
        </p>
      ) : (
        <div className="mt-6 grid grid-cols-2 gap-4 pb-32 sm:grid-cols-3 lg:grid-cols-4">
          {visibleGames.map((g, i) => (
            <SelectableGameCard
              key={g.appId}
              game={g}
              selected={selected.has(g.appId)}
              onToggle={onToggle}
              priority={i < 4}
            />
          ))}
        </div>
      )}

      <div className="fixed inset-x-0 bottom-0 z-10 border-t border-zinc-800 bg-zinc-950/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-6 py-3">
          <p className="text-sm text-zinc-300">
            <span className="font-semibold text-zinc-100">{selectedCount}</span> selected
            {!canSpin && selectedCount === 1 && (
              <span className="ml-2 text-xs text-zinc-500">(pick at least 2 to spin)</span>
            )}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleSelectAllVisible}
              disabled={visibleGames.length === 0}
              className="inline-flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <ListPlus className="h-3.5 w-3.5" aria-hidden="true" />
              Select all visible
            </button>
            <button
              type="button"
              onClick={onClear}
              disabled={selectedCount === 0}
              className="inline-flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              Clear
            </button>
            <button
              type="button"
              onClick={onSpin}
              disabled={!canSpin}
              className="inline-flex items-center gap-2 rounded-md bg-sky-500 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Dices className="h-4 w-4" aria-hidden="true" />
              Spin ({selectedCount})
            </button>
          </div>
        </div>
      </div>
    </>
  );
}

function ChipButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={[
        'rounded-full border px-3 py-1.5 text-xs font-medium transition-colors',
        active
          ? 'border-sky-500 bg-sky-500/20 text-sky-100'
          : 'border-zinc-700 bg-zinc-900/60 text-zinc-300 hover:bg-zinc-800',
      ].join(' ')}
    >
      {children}
    </button>
  );
}
