# Spin the Wheel Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a "Spin the Wheel" button on `/squad/ready` that weighted-randomly picks one of the top recommendations to break decision paralysis and surface the visible match-percent ranking as a playful action.

**Architecture:** A pure `weightedPick` helper does the selection (fully testable, no DOM). A client `SpinTheWheel` component owns the spin animation and calls back to the page with a chosen `appId`. The page stores the chosen `appId` and applies a glow ring to the matching `GameCard`. Wheel operates on the *filtered+sorted* recommendations the user is already looking at — so narrowing to "Co-op" and spinning only picks from co-op games.

**Tech Stack:** React 19 (client-component), Tailwind 4, vitest, `Math.random` (seeded `rng` injection for tests). No new dependencies.

---

## Scope notes

- **No backend.** No new routes, no schema, no session storage. Chosen pick is in-memory on the page.
- **No `/results/:sessionId` support this session.** The public shared page is a server component; adding the wheel there means hoisting a new client child + making the pick reproducible across viewers. Deferred.
- **Wheel picks from the currently-rendered list.** If the user has filters active, the wheel respects them. Works on up to the full top-10.
- **Visual spin is transform-based.** No canvas, no Framer Motion, no sound.

## File Structure

- `src/lib/weighted-pick.ts` (new) — pure `weightedPick` helper. Generic over items, takes a weight function and optional RNG.
- `src/lib/weighted-pick.test.ts` (new) — vitest, co-located per project convention.
- `src/components/SpinTheWheel.tsx` (new) — client component. Owns button, reel animation, local spinning state. Calls `onPick(appId)` when the reveal lands.
- `src/app/squad/ready/page.tsx` (modify) — add `pickedAppId` state, render `<SpinTheWheel />` above the recommendations grid, wrap the chosen card in a ring, reset pick when filters/sort/familiarity change.
- `agent_docs/architecture.md` (modify) — add Spin the Wheel to the component list.
- `CLAUDE.md` (modify) — add `SpinTheWheel.tsx` to the Project Structure tree.

---

## Task 1: `weightedPick` helper (TDD)

**Files:**
- Create: `src/lib/weighted-pick.ts`
- Create: `src/lib/weighted-pick.test.ts`

- [ ] **Step 1: Write the failing tests**

Create `src/lib/weighted-pick.test.ts` with:

```ts
import { describe, it, expect } from 'vitest';
import { weightedPick } from './weighted-pick';

describe('weightedPick', () => {
  it('returns null for an empty array', () => {
    expect(weightedPick([], () => 1)).toBeNull();
  });

  it('returns the only item when given a single-item array', () => {
    const items = [{ id: 'a' }];
    expect(weightedPick(items, () => 5)).toBe(items[0]);
  });

  it('returns null when all weights are zero', () => {
    const items = [{ id: 'a' }, { id: 'b' }];
    expect(weightedPick(items, () => 0)).toBeNull();
  });

  it('treats negative weights as zero', () => {
    const items = [
      { id: 'a', w: -10 },
      { id: 'b', w: 5 },
    ];
    expect(weightedPick(items, (x) => x.w, () => 0.999)).toEqual({ id: 'b', w: 5 });
  });

  it('picks proportionally to weight using the injected rng', () => {
    const items = [
      { id: 'a', w: 1 },
      { id: 'b', w: 3 },
    ];
    // total = 4. rng=0.1 → cumulative 0.4, falls into a (0..1).
    expect(weightedPick(items, (x) => x.w, () => 0.1)?.id).toBe('a');
    // rng=0.5 → cumulative 2.0, falls into b (1..4).
    expect(weightedPick(items, (x) => x.w, () => 0.5)?.id).toBe('b');
    // rng=0.99 → cumulative 3.96, still in b.
    expect(weightedPick(items, (x) => x.w, () => 0.99)?.id).toBe('b');
  });

  it('selects roughly proportionally to weights over many trials', () => {
    const items = [
      { id: 'a', w: 1 },
      { id: 'b', w: 9 },
    ];
    let aCount = 0;
    const trials = 10000;
    for (let i = 0; i < trials; i++) {
      if (weightedPick(items, (x) => x.w)?.id === 'a') aCount++;
    }
    // Expected ~10%. Allow a wide band.
    expect(aCount / trials).toBeGreaterThan(0.07);
    expect(aCount / trials).toBeLessThan(0.13);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run src/lib/weighted-pick.test.ts`
Expected: FAIL with "Cannot find module './weighted-pick'".

- [ ] **Step 3: Implement `weightedPick`**

Create `src/lib/weighted-pick.ts`:

```ts
/**
 * Pure weighted-random selection. Deterministic when `rng` is injected.
 *
 * Returns null if the list is empty or all resolved weights are <= 0.
 * Negative or non-finite weights are coerced to 0.
 */
export function weightedPick<T>(
  items: readonly T[],
  weightFn: (item: T) => number,
  rng: () => number = Math.random,
): T | null {
  if (items.length === 0) return null;

  const weights: number[] = [];
  let total = 0;
  for (const item of items) {
    const raw = weightFn(item);
    const w = Number.isFinite(raw) && raw > 0 ? raw : 0;
    weights.push(w);
    total += w;
  }
  if (total <= 0) return null;

  const target = rng() * total;
  let cumulative = 0;
  for (let i = 0; i < items.length; i++) {
    cumulative += weights[i];
    if (target < cumulative) return items[i];
  }
  // Fallback for rng=1.0 floating-point edge case.
  return items[items.length - 1];
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run src/lib/weighted-pick.test.ts`
Expected: 6 passing tests.

- [ ] **Step 5: Commit**

```bash
git add src/lib/weighted-pick.ts src/lib/weighted-pick.test.ts
git commit -m "feat(spin-the-wheel): add weightedPick helper with tests"
```

---

## Task 2: `SpinTheWheel` component (static pick, no animation)

Build the component + wire it in with an instant "pick" first. Animation is Task 4. This lets us validate the state flow end-to-end before layering CSS.

**Files:**
- Create: `src/components/SpinTheWheel.tsx`

- [ ] **Step 1: Create the component**

Create `src/components/SpinTheWheel.tsx`:

```tsx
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
```

- [ ] **Step 2: Verify TypeScript compiles**

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add src/components/SpinTheWheel.tsx
git commit -m "feat(spin-the-wheel): add SpinTheWheel component (instant pick)"
```

---

## Task 3: Wire `SpinTheWheel` into `/squad/ready` with chosen-card glow

**Files:**
- Modify: `src/app/squad/ready/page.tsx`

- [ ] **Step 1: Add `pickedAppId` state + import SpinTheWheel**

In `src/app/squad/ready/page.tsx`, add the import near the existing component imports (after `GameCard`):

```tsx
import { SpinTheWheel } from '@/components/SpinTheWheel';
```

Inside `SquadReadyPage`, add `pickedAppId` state next to the existing `filterMode`/`sortOrder` state declarations (around line 136-138):

```tsx
const [pickedAppId, setPickedAppId] = useState<number | null>(null);
```

- [ ] **Step 2: Reset the pick when the underlying list could change**

Still inside `SquadReadyPage`, add an effect that clears `pickedAppId` when filters, sort, or the recommendation data itself changes — a stale pick pointing at a hidden card would look broken.

Add after the existing `useEffect` block that debounces familiarity (after line 145):

```tsx
useEffect(() => {
  setPickedAppId(null);
}, [filterMode, unplayedOnly, sortOrder, recommend.data]);
```

- [ ] **Step 3: Pass `pickedAppId` + setter into `Results`**

Extend the `<Results ... />` JSX (around lines 299-321) with two new props:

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
  pickedAppId={pickedAppId}
  onPickedAppIdChange={setPickedAppId}
  onRetry={() => {
    recommend.refetch();
  }}
  recommendError={recommend.error ?? null}
/>
```

- [ ] **Step 4: Extend the `Results` signature**

In the `function Results({...})` destructure block (around line 328-360), add:

```tsx
pickedAppId,
onPickedAppIdChange,
```

And in the type annotation:

```tsx
pickedAppId: number | null;
onPickedAppIdChange: (appId: number | null) => void;
```

- [ ] **Step 5: Render `SpinTheWheel` and glow the chosen card**

Inside the `Results` component, replace the recommendations block (the `recommendError ? ... : recommendation === null ? ... : recommendation.recommendations.length > 0 ? ...` section around lines 438-502) with this version. The two changes: render `<SpinTheWheel />` between the FilterBar and the grid, and wrap the chosen card in a ring:

```tsx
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
```

- [ ] **Step 6: Run typecheck + tests**

Run: `npx tsc --noEmit && npx vitest run`
Expected: typecheck passes; all existing tests pass (no regressions); 6 new weighted-pick tests pass.

- [ ] **Step 7: Manual smoke test**

Start dev server: `npm run dev`.
Navigate to `/squad` → pick some friends → `/squad/ready`.
Wait for recommendations to load.
Click "Spin the wheel" → observe a sky-blue pick panel appears above the grid, and one card in the grid gets a sky-400 ring.
Click "Spin again" → ring disappears, spin button returns.
Change filter (e.g. pick "Co-op"): any existing pick resets and wheel now only considers co-op games.

- [ ] **Step 8: Commit**

```bash
git add src/app/squad/ready/page.tsx
git commit -m "feat(spin-the-wheel): wire SpinTheWheel into /squad/ready with chosen-card glow"
```

---

## Task 4: Spin animation

Add a transform-based reel animation. The reveal is delayed by ~2s so it feels like a spin, not a shrug.

**Files:**
- Modify: `src/components/SpinTheWheel.tsx`

- [ ] **Step 1: Add spinning state + reel rendering**

Replace the entirety of `src/components/SpinTheWheel.tsx` with:

```tsx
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

export function SpinTheWheel({ items, pickedAppId, onPick }: Props) {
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
    const chosen = weightedPick(items, (g) => Math.max(1, g.matchPercent));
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
          Weighted by match score · {items.length} game{items.length === 1 ? '' : 's'} eligible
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
              transform: `translateX(${spinning ? -finalOffsetPx : -finalOffsetPx}px)`,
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
```

Key mechanics:
- `buildReel` generates a list where the last tile is the pre-chosen winner; filler tiles are random picks from `items`.
- The strip starts at `translateX(0)`, then — via the `ref` callback reflow trick — transitions to `translateX(-finalOffsetPx)` so the final tile lands under the centre indicator.
- `SPIN_DURATION_MS` matches the CSS transition duration so the `onPick` callback fires exactly as the animation settles.
- Cleanup on unmount prevents the timer firing after the component goes away.
- When `pickedAppId` is cleared externally (filters changed) the reel collapses.

- [ ] **Step 2: Verify TypeScript compiles**

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 3: Run full test suite**

Run: `npx vitest run`
Expected: all tests pass (no regressions).

- [ ] **Step 4: Manual smoke test**

Start dev server: `npm run dev`.
Navigate to `/squad/ready` with a squad + recommendations loaded.
Click "Spin the wheel":
- Reel strip appears, filled with header images.
- Strip animates left, decelerating over ~2.2s, landing on the winner.
- Chosen game's card in the grid below gets a sky ring.
- Reveal panel shows the chosen name + match %.

Click "Spin again":
- Reel + reveal disappear.
- Ring clears from grid.
- Button returns.

Change the familiarity slider (wait for debounce) or filter: any current pick resets cleanly.

- [ ] **Step 5: Commit**

```bash
git add src/components/SpinTheWheel.tsx
git commit -m "feat(spin-the-wheel): add reel spin animation"
```

---

## Task 5: Docs

**Files:**
- Modify: `agent_docs/architecture.md`
- Modify: `CLAUDE.md`

- [ ] **Step 1: Update `agent_docs/architecture.md`**

Open `agent_docs/architecture.md`. Find the section that lists client components (search for `GameCard` — there should be an existing list of components). Add a new entry after `GameCard`:

```markdown
- **`src/components/SpinTheWheel.tsx`** — Client-side reel that weighted-randomly
  picks one of the currently-visible recommendations (weight = matchPercent).
  Uses `src/lib/weighted-pick.ts` for the selection. Pure visual polish on
  `/squad/ready` — no backend, no persistence. Resets when filters or
  recommendation data change. Not yet wired into `/results/:sessionId`.
```

If no component list exists, add a new subsection titled "Client components" with the above content as the first entry.

- [ ] **Step 2: Update `CLAUDE.md` project structure**

Open `CLAUDE.md`. Find the `components/` block in the Project Structure tree:

```
├── components/
│   ├── GameCard.tsx
│   ├── FriendSelector.tsx
│   ├── ScoreBar.tsx
│   ├── FilterControls.tsx
│   ├── PreferenceSliders.tsx
│   └── ApiKeySetup.tsx
```

Note: this tree may be out of date — inspect the actual `src/components/` directory and reconcile. At minimum, add `SpinTheWheel.tsx` to the list. Keep alphabetical order if the existing list is alphabetical; otherwise append.

Example replacement (adjust to match reality on disk):

```
├── components/
│   ├── ApiKeySetup.tsx
│   ├── FriendCard.tsx
│   ├── GameCard.tsx
│   ├── ManualSteamIdInput.tsx
│   └── SpinTheWheel.tsx
```

- [ ] **Step 3: Commit**

```bash
git add agent_docs/architecture.md CLAUDE.md
git commit -m "docs(spin-the-wheel): document component + update project structure"
```

---

## Self-review checklist (done by plan author)

- **Spec coverage:** Weighted pick (Task 1), UI trigger + reveal (Task 2), page integration + glow (Task 3), animation (Task 4), docs (Task 5). All scope items covered.
- **Pure helper separation:** `weightedPick` is testable in isolation; no DOM, no React imports.
- **Reset triggers:** `pickedAppId` resets on filter, sort, and `recommend.data` change. Familiarity slider change triggers a new `recommend.data`, which cascades — no extra dep needed.
- **YAGNI:** no persistence, no `/results/:sessionId`, no new API routes, no new deps. Animation is hand-rolled Tailwind + inline styles, not a library.
- **TDD:** Task 1 follows strict test-first. Subsequent tasks are UI/integration where manual smoke is the right loop.
- **Commit cadence:** 5 commits — one per task — matching project style.

---

## Notes for the implementer

- **Turbopack on Windows**: if the dev server crashes with `0xc0000142` after these edits, delete `.next/` and restart — this has bitten us before in new worktrees.
- **React Query stability**: unlike Session 11's share-mutation effect, this plan's `useEffect` dependency on `recommend.data` is safe because `pickedAppId` state is local and doesn't loop back into any query.
- **Accessibility**: the reel is marked `aria-hidden="true"` intentionally — the reveal panel announces the winner via normal text, which is the informative content. If you add any live-region announcement, scope it to the reveal panel only.
- **Test isolation**: `weightedPick` tests use an injected `rng`. Don't reach for `vi.spyOn(Math, 'random')`.
