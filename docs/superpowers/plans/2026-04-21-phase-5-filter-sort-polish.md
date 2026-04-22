# Phase 5 (Session 12) — Filter / Sort / Polish Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Complete Phase 5's remaining polish: filter chips (mode + Unplayed Gems preset) and a sort dropdown on `/squad/ready`, proper skeleton loaders while recommendations are in flight, a friendly error panel if recommend fails, and a mobile responsive audit that fixes the sharp edges (slider cramping, share URL overflow).

**Architecture:** All filtering and sorting is client-side — the recommendation response from `/api/recommend` is a complete ranked list, and we reshape it in-browser via pure helpers (`src/lib/squad-filters.ts`). No new API work. UI state lives in `SquadReadyPage`, passed into `Results` as props. Skeleton and error states replace the existing "Ranking shared games…" placeholder in the Recommendations section. Mobile polish is pragmatic (breakpoint fixes for known cramped zones), not a redesign.

**Tech Stack:** TypeScript, vitest, React 19, Tailwind 4. No new dependencies.

---

## Scope boundary

**In scope:**
- `src/lib/squad-filters.ts` — pure `filterRecommendations` + `sortRecommendations` helpers with unit tests.
- Filter chips on `/squad/ready`: mode selector (All / Co-op / PvP) + "Unplayed Gems" toggle preset.
- Sort dropdown: "Match score" (default) / "Novelty" / "Alphabetical".
- Skeleton loader grid while `recommend` query is in flight (replaces the "Ranking shared games…" text).
- Error panel when `recommend.isError` with a Try again button that calls `recommend.refetch()`.
- Mobile responsive pass: share URL input doesn't overflow, slider fills width, chip row wraps cleanly.
- `agent_docs/architecture.md` directory map — add the new `src/lib/squad-filters.ts` entry.

**Out of scope (deferred):**
- MMO mode chip — SteamSpy tag is flaky and rarely distinguishes; Phase 6 could reintroduce if needed.
- Search within results — YAGNI for a 10-item list.
- Per-genre filtering — 15+ genres would need a multi-select UX. Phase 5.5 if demand emerges.
- `shareMutation.isError` UI polish — the share flow is additive; if it fails, recommendations still render. Defer noise reduction to Phase 6.
- Full responsive redesign — current breakpoints are passable. Quick touch-ups only.
- New Steam API fields (release date parsing, SteamSpy median) — still deferred per earlier plans.

---

## Design notes

**Why client-side filter/sort.** The recommendation payload is ≤10 items + top-3 near-misses. Server-side filtering adds round-trip latency for a change as small as toggling a chip. Client-side is instant.

**"Unplayed Gems" definition.** The recommendation response includes `breakdown.collectivePlaytime ∈ [0, 1]` — the normalised aggregate playtime across the squad for that game. Under the Session 11 rebalance, `collectivePlaytime = 0` when nobody has any playtime on the game, and any non-zero value means at least one member has touched it. "Unplayed Gems" = `collectivePlaytime === 0`. Simple, exact, already computed.

**Sort determinism.** `sortRecommendations` is stable (Array.prototype.sort is stable in ES2019+). When two games have identical sort keys (e.g. same matchPercent or same name), their original order is preserved. This matters for the "Match score" sort which is already the server's order — the function is effectively a no-op at default settings.

**Error panel vs. retry.** React Query's `refetch()` is safer than a full page reload — it preserves the already-loaded find-games + enrichment data. One "Try again" button, no need for a "go home" link.

---

## File Structure

**New files:**

| File | Responsibility |
|---|---|
| `src/lib/squad-filters.ts` | Pure `filterRecommendations(recs, opts) → recs` and `sortRecommendations(recs, order) → recs`. Exports `FilterMode` and `SortOrder` types. |
| `src/lib/squad-filters.test.ts` | Unit tests — filtering by mode, unplayed preset, combined filter+sort, empty input, stable sort. |

**Modified files:**

| File | What changes |
|---|---|
| `src/app/squad/ready/page.tsx` | Filter/sort state (`filterMode`, `unplayedOnly`, `sortOrder`). Chip + dropdown UI. Skeleton + error panel replacing "Ranking shared games…". Responsive tweaks (share input `min-w-0`, slider width fix). |
| `src/components/GameCard.tsx` | Minor responsive tweak: verify header image `sizes` attribute, fix any overflow on mobile. (Likely no changes needed — include in Task 4 audit only if something's actually broken.) |
| `agent_docs/architecture.md` | Add `src/lib/squad-filters.ts` to directory map. |

**Not touched:**

- `src/lib/algorithm/*` — stays pure, no new deps.
- Any route handlers — client-side only change.
- Schema, migrations — none.

---

## Task 1: `src/lib/squad-filters.ts` + tests (TDD)

**Files:**
- Create: `D:\Web Development\VennLobby\src\lib\squad-filters.ts`
- Create: `D:\Web Development\VennLobby\src\lib\squad-filters.test.ts`

**Design:** Two pure functions with narrow type exports. `filterRecommendations({ mode, unplayedOnly })` applies mode + unplayed filters sequentially. `sortRecommendations(order)` sorts in place on a copy. Both return new arrays — no mutation of inputs.

### Step 1: Write the failing tests

Write EXACTLY to `src/lib/squad-filters.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import {
  filterRecommendations,
  sortRecommendations,
  type Recommendation,
} from './squad-filters';

function rec(overrides: Partial<Recommendation> = {}): Recommendation {
  return {
    appId: overrides.appId ?? 1,
    name: overrides.name ?? 'Test Game',
    matchPercent: overrides.matchPercent ?? 50,
    categories: overrides.categories ?? [],
    breakdown: overrides.breakdown ?? {
      genreCompatibility: 0,
      collectivePlaytime: 0,
      recencyBonus: 0,
      engagementBalance: 0,
      noveltyFactor: 0,
      qualityFloor: 0,
    },
  };
}

describe('filterRecommendations', () => {
  it('returns all when mode is "all" and unplayedOnly is false', () => {
    const recs = [rec({ appId: 1 }), rec({ appId: 2 })];
    const out = filterRecommendations(recs, { mode: 'all', unplayedOnly: false });
    expect(out.map((r) => r.appId)).toEqual([1, 2]);
  });

  it('keeps only co-op games when mode is "coop"', () => {
    const recs = [
      rec({ appId: 1, categories: [{ id: 9, description: 'Co-op' }] }),
      rec({ appId: 2, categories: [{ id: 36, description: 'Online PvP' }] }),
      rec({ appId: 3, categories: [{ id: 38, description: 'Online Co-op' }] }),
      rec({ appId: 4, categories: [{ id: 1, description: 'Multi-player' }] }),
    ];
    const out = filterRecommendations(recs, { mode: 'coop', unplayedOnly: false });
    expect(out.map((r) => r.appId).sort()).toEqual([1, 3]);
  });

  it('keeps only PvP games when mode is "pvp"', () => {
    const recs = [
      rec({ appId: 1, categories: [{ id: 9, description: 'Co-op' }] }),
      rec({ appId: 2, categories: [{ id: 36, description: 'Online PvP' }] }),
      rec({ appId: 3, categories: [{ id: 49, description: 'PvP' }] }),
    ];
    const out = filterRecommendations(recs, { mode: 'pvp', unplayedOnly: false });
    expect(out.map((r) => r.appId).sort()).toEqual([2, 3]);
  });

  it('keeps only games with zero collective playtime when unplayedOnly is true', () => {
    const recs = [
      rec({ appId: 1, breakdown: { genreCompatibility: 0, collectivePlaytime: 0, recencyBonus: 0, engagementBalance: 0, noveltyFactor: 0, qualityFloor: 0 } }),
      rec({ appId: 2, breakdown: { genreCompatibility: 0, collectivePlaytime: 0.3, recencyBonus: 0, engagementBalance: 0, noveltyFactor: 0, qualityFloor: 0 } }),
      rec({ appId: 3, breakdown: { genreCompatibility: 0, collectivePlaytime: 0, recencyBonus: 0, engagementBalance: 0, noveltyFactor: 0, qualityFloor: 0 } }),
    ];
    const out = filterRecommendations(recs, { mode: 'all', unplayedOnly: true });
    expect(out.map((r) => r.appId).sort()).toEqual([1, 3]);
  });

  it('combines mode and unplayedOnly (AND semantics)', () => {
    const recs = [
      rec({ appId: 1, categories: [{ id: 9, description: 'Co-op' }], breakdown: { genreCompatibility: 0, collectivePlaytime: 0, recencyBonus: 0, engagementBalance: 0, noveltyFactor: 0, qualityFloor: 0 } }),
      rec({ appId: 2, categories: [{ id: 9, description: 'Co-op' }], breakdown: { genreCompatibility: 0, collectivePlaytime: 0.5, recencyBonus: 0, engagementBalance: 0, noveltyFactor: 0, qualityFloor: 0 } }),
      rec({ appId: 3, categories: [{ id: 36, description: 'Online PvP' }], breakdown: { genreCompatibility: 0, collectivePlaytime: 0, recencyBonus: 0, engagementBalance: 0, noveltyFactor: 0, qualityFloor: 0 } }),
    ];
    const out = filterRecommendations(recs, { mode: 'coop', unplayedOnly: true });
    expect(out.map((r) => r.appId)).toEqual([1]);
  });

  it('returns an empty array unchanged', () => {
    const out = filterRecommendations([], { mode: 'all', unplayedOnly: false });
    expect(out).toEqual([]);
  });

  it('does not mutate the input array', () => {
    const recs = [rec({ appId: 1 }), rec({ appId: 2 })];
    const original = [...recs];
    filterRecommendations(recs, { mode: 'coop', unplayedOnly: false });
    expect(recs).toEqual(original);
  });
});

describe('sortRecommendations', () => {
  it('preserves input order for sort="match"', () => {
    const recs = [
      rec({ appId: 1, matchPercent: 60 }),
      rec({ appId: 2, matchPercent: 80 }),
      rec({ appId: 3, matchPercent: 40 }),
    ];
    const out = sortRecommendations(recs, 'match');
    expect(out.map((r) => r.appId)).toEqual([1, 2, 3]);
  });

  it('sorts by noveltyFactor descending for sort="novelty"', () => {
    const recs = [
      rec({ appId: 1, breakdown: { genreCompatibility: 0, collectivePlaytime: 0, recencyBonus: 0, engagementBalance: 0, noveltyFactor: 0.3, qualityFloor: 0 } }),
      rec({ appId: 2, breakdown: { genreCompatibility: 0, collectivePlaytime: 0, recencyBonus: 0, engagementBalance: 0, noveltyFactor: 0.9, qualityFloor: 0 } }),
      rec({ appId: 3, breakdown: { genreCompatibility: 0, collectivePlaytime: 0, recencyBonus: 0, engagementBalance: 0, noveltyFactor: 0.6, qualityFloor: 0 } }),
    ];
    const out = sortRecommendations(recs, 'novelty');
    expect(out.map((r) => r.appId)).toEqual([2, 3, 1]);
  });

  it('sorts by name ascending for sort="alpha"', () => {
    const recs = [
      rec({ appId: 1, name: 'Portal 2' }),
      rec({ appId: 2, name: 'Dota 2' }),
      rec({ appId: 3, name: 'Apex Legends' }),
    ];
    const out = sortRecommendations(recs, 'alpha');
    expect(out.map((r) => r.name)).toEqual(['Apex Legends', 'Dota 2', 'Portal 2']);
  });

  it('places nulls last when sorting alphabetically', () => {
    const recs = [
      rec({ appId: 1, name: 'Portal 2' }),
      rec({ appId: 2, name: null }),
      rec({ appId: 3, name: 'Dota 2' }),
    ];
    const out = sortRecommendations(recs, 'alpha');
    expect(out.map((r) => r.name)).toEqual(['Dota 2', 'Portal 2', null]);
  });

  it('does not mutate the input array', () => {
    const recs = [
      rec({ appId: 1, name: 'B Game' }),
      rec({ appId: 2, name: 'A Game' }),
    ];
    const original = [...recs];
    sortRecommendations(recs, 'alpha');
    expect(recs).toEqual(original);
  });
});
```

### Step 2: Run tests; expect fail

```bash
cd 'D:/Web Development/VennLobby' && npm test -- squad-filters
```
Expected: `Cannot find module './squad-filters'`.

### Step 3: Implement

Write EXACTLY to `src/lib/squad-filters.ts`:

```ts
import { COOP_CATEGORY_IDS, PVP_CATEGORY_IDS } from '@/lib/algorithm/multiplayer';

export interface Recommendation {
  appId: number;
  name: string | null;
  matchPercent: number;
  categories: Array<{ id: number; description: string }>;
  breakdown: {
    genreCompatibility: number;
    collectivePlaytime: number;
    recencyBonus: number;
    engagementBalance: number;
    noveltyFactor: number;
    qualityFloor: number;
  };
}

export type FilterMode = 'all' | 'coop' | 'pvp';
export type SortOrder = 'match' | 'novelty' | 'alpha';

export interface FilterOptions {
  mode: FilterMode;
  unplayedOnly: boolean;
}

function hasAnyCategory(
  categories: Recommendation['categories'],
  ids: ReadonlySet<number>,
): boolean {
  for (const c of categories) {
    if (ids.has(c.id)) return true;
  }
  return false;
}

export function filterRecommendations<T extends Recommendation>(
  recs: T[],
  opts: FilterOptions,
): T[] {
  return recs.filter((r) => {
    if (opts.mode === 'coop' && !hasAnyCategory(r.categories, COOP_CATEGORY_IDS)) {
      return false;
    }
    if (opts.mode === 'pvp' && !hasAnyCategory(r.categories, PVP_CATEGORY_IDS)) {
      return false;
    }
    if (opts.unplayedOnly && r.breakdown.collectivePlaytime > 0) {
      return false;
    }
    return true;
  });
}

export function sortRecommendations<T extends Recommendation>(
  recs: T[],
  order: SortOrder,
): T[] {
  const copy = [...recs];
  if (order === 'novelty') {
    copy.sort((a, b) => b.breakdown.noveltyFactor - a.breakdown.noveltyFactor);
  } else if (order === 'alpha') {
    copy.sort((a, b) => {
      if (a.name === null && b.name === null) return 0;
      if (a.name === null) return 1;
      if (b.name === null) return -1;
      return a.name.localeCompare(b.name);
    });
  }
  // 'match' → no-op, preserves caller's order
  return copy;
}
```

### Step 4: Run tests; expect 12 passing

```bash
cd 'D:/Web Development/VennLobby' && npm test -- squad-filters
```
Expected: 12 passed.

### Step 5: Full suite

```bash
cd 'D:/Web Development/VennLobby' && npm test
```
Expected: 110 passed (98 + 12 new).

### Step 6: Typecheck + lint

```bash
cd 'D:/Web Development/VennLobby' && npx tsc --noEmit && npm run lint
```

### Step 7: Commit

```bash
cd 'D:/Web Development/VennLobby' && git add src/lib/squad-filters.ts src/lib/squad-filters.test.ts && git commit -m "feat(squad): pure filter + sort helpers for recommendations"
```

---

## Task 2: Wire filter chips + sort dropdown into `/squad/ready`

**Files:**
- Modify: `D:\Web Development\VennLobby\src\app\squad\ready\page.tsx`

**Design:** Three new pieces of state in `SquadReadyPage` — `filterMode`, `unplayedOnly`, `sortOrder`. `Results` receives them as props alongside setters. Inside `Results`, before the recommendation grid renders, run `sortRecommendations(filterRecommendations(recommendations, {mode, unplayedOnly}), sort)`. Empty-state message when the filter returns no games.

The chip bar sits directly above the "Top recommendations" grid. Structure: mode chips on the left, unplayed toggle in the middle, sort dropdown on the right — all inside a single horizontally-scrollable flex row on narrow viewports.

### Step 1: Read the current `page.tsx`

Orient yourself on the current structure — especially the `Results` function and where the recommendations grid is rendered.

### Step 2: Add state in `SquadReadyPage`

Find the block with existing useState declarations (near `const [familiarity, setFamiliarity] = useState(0.5);`). Directly after the familiarity/debouncedFamiliarity pair, add:

```tsx
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [unplayedOnly, setUnplayedOnly] = useState(false);
  const [sortOrder, setSortOrder] = useState<SortOrder>('match');
```

Add the imports at the top of the file — find the existing import list and add:

```tsx
import {
  filterRecommendations,
  sortRecommendations,
  type FilterMode,
  type SortOrder,
} from '@/lib/squad-filters';
```

### Step 3: Thread state into `Results`

Find the existing `<Results>` call site. Currently it passes `data, categoriesByAppId, isFreeByAppId, recommendation, shareUrl, familiarity, onFamiliarityChange`. Add six more props:

```tsx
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
          />
```

Update the `Results` function signature. Find the current signature (destructured params + type block). Add to the destructuring and the type block:

```tsx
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
}) {
```

### Step 4: Apply filter + sort inside `Results`

Find the "Top recommendations" section inside `Results` — currently renders `recommendation.recommendations.map(...)` directly. Directly above that section (after the share widget section and the Balance-of-picks section), compute the filtered list:

Find this block (the existing "Top recommendations" conditional):

```tsx
      {recommendation === null ? (
        <p className="mt-8 text-sm text-zinc-400">Ranking shared games…</p>
      ) : recommendation.recommendations.length > 0 ? (
        <section className="mt-8">
          <div className="flex items-baseline justify-between">
            <h2 className="text-sm font-semibold uppercase tracking-wide text-zinc-500">
              Top recommendations
            </h2>
            <p className="text-xs text-zinc-600">Ranked by group match score</p>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
            {recommendation.recommendations.map((g, i) => (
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
      ) : null}
```

Replace the entire block with:

```tsx
      {recommendation === null ? (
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
              <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
                {filtered.map((g, i) => (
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
            );
          })()}
        </section>
      ) : null}
```

This keeps the "when recommendation is null → loading" branch but now routes to a skeleton component (defined in Task 3). We also introduce the `FilterBar` sub-component which you'll define below.

### Step 5: Add `FilterBar` sub-component

Near the existing helper sub-components at the bottom of `page.tsx` (somewhere around `ShareLink`, `EmptyIdsPanel`, etc.), add:

```tsx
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
```

### Step 6: Typecheck + lint + tests

```bash
cd 'D:/Web Development/VennLobby' && npx tsc --noEmit && npm run lint && npm test
```
Expected: zero tsc errors, zero lint warnings, 110 tests pass.

Note: `tsc` will fail at this step because `RecommendationsSkeleton` is referenced but not defined yet — that's in Task 3. If so, continue to Task 3 immediately. Do NOT commit Task 2 in a broken state.

Actually, to keep each commit green: temporarily inline a placeholder skeleton. Replace the `<RecommendationsSkeleton />` reference with a simple inline loading block for the duration of this task:

```tsx
      {recommendation === null ? (
        <p className="mt-8 text-sm text-zinc-400">Ranking shared games…</p>
      ) : recommendation.recommendations.length > 0 ? (
```

i.e. keep the original "Ranking shared games…" text in this task. Task 3 will replace it with the skeleton. This keeps Task 2 independently committable.

Re-run tsc/lint/tests — should all be green.

### Step 7: Commit

```bash
cd 'D:/Web Development/VennLobby' && git add src/app/squad/ready/page.tsx && git commit -m "feat(squad): filter chips + sort dropdown for recommendations"
```

---

## Task 3: Skeleton loader + error panel for the `recommend` query

**Files:**
- Modify: `D:\Web Development\VennLobby\src\app\squad\ready\page.tsx`

**Design:** Two new sub-components colocated with the existing helpers.

- `RecommendationsSkeleton` — renders 8 pulse-animated card placeholders in the same 2/3/4-column grid layout as real recommendations. Matches the existing `LoadingState` pattern used for the intersection grid.
- `RecommendationsError` — renders a friendly panel when `recommend.isError`, with the error message + a "Try again" button wired to `recommend.refetch()`.

The `recommend.isError` branch needs access to `recommend.refetch`, which lives in `SquadReadyPage` (where the `useQuery` is). Thread it via prop as `onRetry: () => void`.

### Step 1: Define the two new sub-components

Near the existing helper components at the bottom of `page.tsx` (after `FilterBar`), add:

```tsx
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
```

Note: `ApiError` is already imported at the top of the file from `@/lib/api-client`. `AlertCircle` from `lucide-react` is also already imported.

### Step 2: Thread `onRetry` + error state into `Results`

Update the `<Results>` call site to pass two more props:

```tsx
            onRetry={() => {
              recommend.refetch();
            }}
            recommendError={recommend.error ?? null}
```

Update the `Results` function signature to accept these two new props:

```tsx
  onRetry: () => void;
  recommendError: Error | null;
```

### Step 3: Use the new components inside `Results`

Find the branching block you left in Task 2:

```tsx
      {recommendation === null ? (
        <p className="mt-8 text-sm text-zinc-400">Ranking shared games…</p>
      ) : recommendation.recommendations.length > 0 ? (
```

Replace the conditional chain with (adds an error branch, replaces the text with the skeleton):

```tsx
      {recommendError ? (
        <RecommendationsError error={recommendError} onRetry={onRetry} />
      ) : recommendation === null ? (
        <RecommendationsSkeleton />
      ) : recommendation.recommendations.length > 0 ? (
```

The subsequent block (the "Top recommendations" section with FilterBar and the filter/sort grid) stays exactly as you wrote it in Task 2.

### Step 4: Typecheck + lint + tests

```bash
cd 'D:/Web Development/VennLobby' && npx tsc --noEmit && npm run lint && npm test
```
Expected: all green, 110 tests.

### Step 5: Smoke test

Start dev server in background:
```bash
cd 'D:/Web Development/VennLobby' && npm run dev
```
Wait 8 seconds.

Hit the shell:
```bash
curl -i -s 'http://localhost:3000/squad/ready?ids=76561198045637685' --max-time 15 2>&1 | head -5
```
Expected: HTTP 200 with "Squad picks" in body.

If Turbopack crashes with `0xc0000142`, clear `.next`: `rm -rf 'D:/Web Development/VennLobby/.next'`. Then retry.

Stop dev server (TaskStop; if port 3000 stays bound, `netstat -ano | grep ':3000 '` → `taskkill //PID <pid> //F`).

### Step 6: Commit

```bash
cd 'D:/Web Development/VennLobby' && git add src/app/squad/ready/page.tsx && git commit -m "feat(squad): skeleton loader + error panel for recommendations"
```

---

## Task 4: Mobile responsive audit + fixes

**Files:**
- Modify: `D:\Web Development\VennLobby\src\app\squad\ready\page.tsx`

**Design:** Targeted fixes for the known cramped areas. Not a redesign.

Known issues to fix:
1. **Share URL input overflows on narrow screens** — parent is `flex items-center gap-2`; the `<input flex-1>` can exceed viewport if the URL is long because flex-1 defaults to min-content. Fix: add `min-w-0` to the input.
2. **FilterBar can wrap awkwardly on <360px** — the sort dropdown at `ml-auto` may end up below the other chips. Already wraps via `flex-wrap`, so this is probably fine. Verify by reading — if the wrap is ugly (sort on its own line centered), we accept it.
3. **Slider section padding feels tight on mobile** — fine as-is (p-4 = 16px all around).
4. **Member pills** — already wrap, touch targets are ≥32px. Pass.
5. **GameCard touch target** — entire card is an `<a>` tag, covers the whole rect. Pass.

### Step 1: Fix share URL overflow

In `page.tsx`, find the `ShareLink` component. The current structure is:

```tsx
    <div className="mt-3 flex items-center gap-2">
      <input
        readOnly
        value={fullUrl}
        className="flex-1 rounded-md border border-sky-900/60 bg-zinc-950 px-3 py-2 text-xs font-mono text-sky-100 focus:border-sky-600 focus:outline-none"
        onFocus={(e) => e.currentTarget.select()}
      />
```

Change the input's className: add `min-w-0`:

```tsx
        className="min-w-0 flex-1 rounded-md border border-sky-900/60 bg-zinc-950 px-3 py-2 text-xs font-mono text-sky-100 focus:border-sky-600 focus:outline-none"
```

### Step 2: Verify FilterBar wraps acceptably

Read the current `FilterBar` JSX. The outer div has `flex flex-wrap items-center gap-2`. On narrow viewports (360px), the chip group + Unplayed Gems button + Sort dropdown will wrap into multiple rows via `flex-wrap`. The `ml-auto` on the Sort block pushes it to the right end of its row, which at narrow widths means a new row below the chips — acceptable.

No change needed. Skip Step 2's edits.

### Step 3: Typecheck + lint + tests

```bash
cd 'D:/Web Development/VennLobby' && npx tsc --noEmit && npm run lint && npm test
```
Expected: 110 passing, zero errors/warnings.

### Step 4: Smoke test at narrow viewport

Start dev server in background, wait 8 seconds. Use DevTools to simulate a 375px viewport — but since we can't control a browser, just confirm the page renders:

```bash
curl -i -s 'http://localhost:3000/squad/ready?ids=76561198045637685' --max-time 15 | head -5
```
Expected: HTTP 200.

Stop dev server.

### Step 5: Commit

```bash
cd 'D:/Web Development/VennLobby' && git add src/app/squad/ready/page.tsx && git commit -m "fix(squad): share URL input doesn't overflow on narrow viewports"
```

Note on scope: only one real fix landed here. That's OK — the audit's purpose was to catch the known bad case and verify the rest was passable. The commit message reflects the single change.

---

## Task 5: Agent docs

**Files:**
- Modify: `D:\Web Development\VennLobby\agent_docs\architecture.md`

### Step 1: Update directory map

In `agent_docs/architecture.md`, find the `src/lib/` section of the Directory map. Add `squad-filters.ts` alphabetically — it belongs after `sessions.ts`, before `steam-api.ts`:

Read the current listing to see the exact structure. Example insertion (adjust tree characters to match):

```md
│   ├── sessions.ts            getSquadSession helper for shareable results
│   ├── squad-filters.ts       Pure client-side recommendation filter + sort helpers
│   ├── steam-api.ts           Server-side Steam proxy, typed errors
```

### Step 2: Commit

```bash
cd 'D:/Web Development/VennLobby' && git add agent_docs/architecture.md && git commit -m "docs(agent-docs): add squad-filters to directory map"
```

### Step 3: Verify

```bash
cd 'D:/Web Development/VennLobby' && git status && git log --oneline main..HEAD
```
Expected: working tree clean, 5 commits ahead of main.

---

## Self-Review

**Spec coverage:**
- ✅ Filter chips (mode + Unplayed Gems) — Task 2
- ✅ Sort dropdown (match / novelty / alpha) — Task 2
- ✅ Skeleton loader — Task 3
- ✅ Error panel with Try again — Task 3
- ✅ Share URL overflow fix (responsive) — Task 4
- ✅ Agent docs directory map — Task 5
- ⏸ MMO mode chip — deferred (scope note)
- ⏸ Search within results — deferred (scope note)
- ⏸ Per-genre filtering — deferred (scope note)

**Placeholder scan:** None. Every step has concrete code and exact commands.

**Type consistency:**
- `Recommendation` type defined in `squad-filters.ts` exports a subset of the page's `RecommendedGame` interface shape (appId, name, matchPercent, categories, breakdown). The `<T extends Recommendation>` generic on both helpers lets callers pass the full `RecommendedGame` without narrowing.
- `FilterMode` and `SortOrder` types exported and imported consistently across the filter file + page.
- `onRetry: () => void` and `recommendError: Error | null` props on `Results` match the calling convention in `SquadReadyPage`.

**Risks:**
1. The IIFE pattern `(() => { ... })()` inside the JSX (Task 2 Step 4) is occasionally flagged as anti-pattern because it breaks reconciliation keys. Mitigated: the inner map uses `key={g.appId}` so React can reconcile correctly. Alternative would be to hoist the `filtered` computation above the JSX return — more readable but requires more restructuring. Keep the IIFE for scope reasons.
2. The error branch takes priority over `recommendation === null` in Task 3 Step 3. This is intentional: if the last `refetch()` errored, show the error panel rather than flipping back to the skeleton.
3. Skeleton renders for a fraction of a second on fast networks — not an issue, but a noticeable improvement over the "Ranking shared games…" text on slow networks.
4. `FilterBar`'s mobile wrap puts the Sort dropdown below the chips — acceptable on small screens, matches common filter UI patterns.

---

**Plan complete and saved to `docs/superpowers/plans/2026-04-21-phase-5-filter-sort-polish.md`.** Two execution options:

**1. Subagent-Driven (recommended)** — I dispatch a fresh subagent per task, review between tasks, fast iteration.

**2. Inline Execution** — Execute tasks in this session using executing-plans, batch execution with checkpoints.

**Which approach?**
