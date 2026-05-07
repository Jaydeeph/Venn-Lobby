# Solo Spin-to-Decide — Design

**Date:** 2026-05-07
**Status:** Design approved, awaiting implementation plan
**Scope:** Single-user flow to load own library, multi-select games, and spin a wheel for a random pick

---

## Goal

A solo path through VennLobby for users who already know who's playing (themselves)
but can't decide what to play. Load library → pick a shortlist → spin → random
pick. No squad, no algorithm, no recommendations.

## Non-goals

- Sharing a spin with other users (no session persistence, no shareable URL).
- Weighted spins by playtime, recency, or any signal — uniform only.
- Influencing or reusing the squad recommendation pipeline.
- Server-side persistence of the user's shortlist.

---

## User flow

1. User lands on `/library` (existing page) and clicks a new "Spin to decide"
   button in the header (next to the existing "Pick squad" button).
2. `/spin` loads, fetching the user's library via the same React Query key as
   `/library` (`['library', 'me']`) — cache hit if visited from `/library`.
3. The page renders:
   - A header (back link, title "Spin to decide", subtitle showing user name)
   - A controls row: search box, three filter chips
     (**Recently played**, **Multiplayer**, **Free**), and a sort dropdown
     (**Most played** / **Recently played** / **Alphabetical**, default
     **Most played**).
   - A grid of `SelectableGameCard`s (click-to-toggle).
   - A sticky bottom bar: "{N} selected", "Select all visible", "Clear",
     and a primary "Spin ({N})" button (disabled when N < 2).
4. Clicking a card toggles its selected state. Selection persists to
   `localStorage` (key `vennlobby_spin_selection`).
5. Clicking **Spin** scrolls to / reveals the existing `SpinTheWheel`
   component below the grid, run with uniform weighting.
6. Result panel shows the picked game with **Launch on Steam** (steam:// link)
   and **Spin again**. Spinning again re-rolls from the same selection.
7. Editing the selection while a result is shown clears the result.

---

## Architecture

### New files

| Path | Purpose |
|---|---|
| `src/app/spin/page.tsx` | Page entry; fetches library, owns view state, composes the selector and wheel. |
| `src/components/SpinSelector.tsx` | Grid + search/sort/filter controls + sticky selection bar. Props: `games`, callbacks for select/clear/spin. |
| `src/components/SelectableGameCard.tsx` | Variant of `GameCard` rendered as a `<button>` with selected ring + checkmark. No `steam://` link. |
| `src/components/LibraryStates.tsx` | Extracted shared panels: `GridSkeleton`, `NoKeyPanel`, `PrivateLibraryPanel`, `EmptyLibraryPanel`, `ErrorPanel`. |
| `src/stores/spin-selection.ts` | Zustand store with `persist` middleware; selection survives reload. |
| `src/lib/spin-filters.ts` | Pure helpers: `applySearch`, `applyChips`, `applySort`. |
| `src/lib/spin-filters.test.ts` | Unit tests for filter helpers. |
| `src/stores/spin-selection.test.ts` | Toggle / setMany / clear / persistence smoke. |

### Modified files

| Path | Change |
|---|---|
| `src/components/SpinTheWheel.tsx` | Add optional `weighting?: 'uniform' \| 'match'` prop, default `'match'`. In uniform mode, every item passes weight 1 to `weightedPick` and the subtitle shows "{N} games eligible" without "X% group match". `/results` continues passing match-weighted items unchanged. |
| `src/app/library/page.tsx` | Replace inline state panels with imports from `LibraryStates.tsx`. Add a "Spin to decide" button next to "Pick squad" in the header. |

### Reused as-is

- `/api/library/me` — no server changes.
- `GameCard` — unchanged; `SelectableGameCard` is a sibling with the same
  visual but a button interaction.
- `weightedPick` — works correctly when all weights are equal.
- React Query cache (`['library', 'me']`).

---

## State

### Selection store (Zustand + `persist`)

```ts
interface SpinSelectionState {
  selected: Set<number>;          // appIds
  toggle(appId: number): void;
  setMany(appIds: number[]): void; // additive (for "Select all visible")
  clear(): void;
}
```

- Persisted to `localStorage` under `vennlobby_spin_selection` as an array
  (sets are not JSON-serialisable; rehydrate as `new Set(arr)`).
- Hydration uses a `useSpinSelectionHydrated` hook mirroring the existing
  `useApiKeyHydrated` pattern (avoids React 19 SSR mismatch).
- On library load, intersect persisted selection with the current library and
  silently drop appIds the user no longer owns.

### Page-local view state (`useState` in `/spin/page.tsx`)

- `searchQuery: string` (default `''`)
- `chips: { recent: boolean; multiplayer: boolean; free: boolean }` (all `false`)
- `sort: 'most-played' | 'recently-played' | 'alphabetical'` (default `'most-played'`)
- `pickedAppId: number | null` (managed by the wheel)

These are deliberately not persisted — they're transient browse state.

### Derived (memoised)

```ts
visibleGames = applySort(applyChips(applySearch(allGames, searchQuery), chips), sort)
selectedGames = allGames.filter(g => selected.has(g.appId))
spinnable = selectedGames.map(g => ({
  appId: g.appId,
  name: g.name,
  headerImageUrl: g.iconUrl,
  matchPercent: 1, // unused in uniform mode
}))
```

---

## Filter and sort semantics

### Search
- Case-insensitive substring match on `name`.
- Null names never match.
- Whitespace trimmed; empty string disables the filter.

### Chips (AND-combined)
- **Recently played** — `playtime2Weeks > 0` (matches the existing "Recent"
  badge on `GameCard`).
- **Multiplayer** — `categories` contains any of
  `[1, 9, 27, 36, 37, 38, 39, 49]` (same list as the squad algorithm).
  Games with no `categories` data fail this filter.
- **Free** — `isFree === true`.

### Sort
- **Most played** — `playtimeForever` desc; tie → name asc (case-insensitive,
  locale-aware); null name last.
- **Recently played** — `playtime2Weeks` desc; tie → `playtimeForever` desc;
  tie → name asc; null name last. Games with `playtime2Weeks === 0` cluster at
  the bottom in their original relative order.
- **Alphabetical** — name asc, case-insensitive, locale-aware; null name last.

---

## Spin behaviour

- Spin button disabled when fewer than 2 games are selected.
- Wheel uses `weightedPick(items, () => 1)` (uniform).
- Result panel: launch button (`steam://run/<appId>`) and "Spin again".
- Editing the selection while a result is showing clears the result via
  the existing `pickedAppId` reset path on `SpinTheWheel`.

---

## Edge cases

| Case | Behaviour |
|---|---|
| Selected game filtered out by chips/search | Stays selected; sticky bar count includes it; not rendered in grid. |
| "Clear" while filters active | Wipes the entire selection, including hidden ones. |
| "Select all visible" with 1000 visible games | Fine — appIds only, no throttling. |
| Persisted appId no longer in library | Dropped silently on hydration. |
| `localStorage` unavailable / quota exceeded | Zustand persist falls back to in-memory; selection doesn't survive reload; no user-facing error. |
| Library still loading | Page shows the shared skeleton; sticky bar hidden. |
| Library error / private / empty / no API key | Reuses panels from `LibraryStates.tsx`; selector hidden. |
| User picks a single game and tries to spin | Spin button is disabled — no fallback path needed. |
| User edits selection mid-spin animation | Wheel's existing `pickedAppId === null` reset collapses the reel. |

---

## Error handling

No new error paths. All states are inherited from `LibraryStates.tsx`:
- Missing API key → CTA to home.
- Private library → privacy-settings instructions.
- Library API error → retry button.
- Empty library → "buy a game" message.

The spin path itself has no failure modes — it's pure client-side selection
and a deterministic random pick.

---

## Testing

Unit tests co-located with sources, picked up by vitest from `src/**/*.test.ts`:

- `src/lib/spin-filters.test.ts`
  - `applySearch`: case-insensitivity, null name, empty query, whitespace
    trim.
  - `applyChips`: each chip individually, AND-combination, null categories
    excluded by Multiplayer.
  - `applySort`: each sort with deterministic ties, null-name handling, empty
    array, single-item array.
- `src/stores/spin-selection.test.ts`
  - `toggle` adds/removes; `setMany` is additive; `clear` empties.
  - Persistence: round-trip through a mocked `localStorage`; hydration drops
    unknown appIds when given a library subset.

No new e2e harness — consistent with the rest of the codebase.

---

## Conventions and constraints

- TypeScript strict.
- British English in user-facing strings ("Spin to decide", "Select all visible").
- No new server routes; no new database tables.
- No persistence of selection on the server — solo flow is purely client-side.
- No Steam API calls beyond the existing `/api/library/me`.
- React 19 / Next 16 patterns: `useSyncExternalStore` for store hydration if
  the standard Zustand pattern triggers the React 19 ESLint rule.

---

## Out of scope (deferred)

- Sharing a spin URL.
- Excluding genres / tags as filter chips (kept to three to ship lean).
- A "history of recent picks" panel.
- Weighted spins.
- Multiple saved shortlists.
