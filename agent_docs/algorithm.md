# Algorithm reference

Phase 4 complete. Session 8 built the pure-function algorithm library under
`src/lib/algorithm/`; Session 9 wired it into `POST /api/recommend` and the
`/squad/ready` UI. The algorithm layer is a strict purity zone — no DB, no
network, no side effects. Anything stateful happens in the route handler
(`src/app/api/recommend/route.ts:22-161`) which does all DB I/O, packages
inputs, calls `buildRecommendation()` once, and serialises the result.

## Modules

All under `src/lib/algorithm/`:

| Module | Purpose |
|---|---|
| `types.ts` | Shared types: `PreferenceProfile`, `ScoringWeights`, `ScoredGame`, `MemberLibrary`, etc. Exports `DEFAULT_SCORING_WEIGHTS`. |
| `recency.ts` | `recencyWeight(playtime2Weeks, playtimeForever)` returns 2.0 / 1.0 / 0.05 (recent / played / never). |
| `multiplayer.ts` | `isMultiplayer(categories)`, `classifyMode(categories, tags)`. Exports category-id sets and `MMO_TAG_NAME`. |
| `preference-profile.ts` | `buildPreferenceProfile(library, metadataByAppId)` → `PreferenceProfile`. Log-weighted by playtime, × recency factor, per-game-normalised tag counts. |
| `candidates.ts` | `computeCandidates(members, metadataByAppId)` → `{ candidates, nearMisses }`. Candidates are multiplayer-only; top 3 near-misses are always returned regardless of multiplayer filter. |
| `group-score.ts` | `scoreCandidates(candidates, members, profiles, metadataByAppId, weights?)` → ranked `ScoredGame[]`. Exports each of the 6 component functions so callers can introspect individual signals. |
| `explain.ts` | `explainMatch(scored)` → short English prose about the top 2 components. |
| `recommend.ts` | `buildRecommendation({ members, currentUserSteamId, metadataByAppId })` → `RecommendResponse` with members, top-10 ranked recommendations, top-3 near-misses, warnings. Pure glue over the other modules. |

## Formulas

### Preference profile (per user)

```
for each game g in library with metadata:
  hours = playtime_forever / 60
  recency = recencyWeight(...)
  weight = log2(1 + hours) × recency
  genreRaw[g.genre] += weight
  tagRaw[t.name]   += weight × (t.count / sum(g.tags.counts))
  if coop category: coopRaw += weight
  if pvp category:  pvpRaw  += weight
  if "Massively Multiplayer" tag: mmoRaw += weight

genreAffinity = normalise(genreRaw)   // sum → 1
tagAffinity   = normalise(tagRaw)
multiplayerMode = split of (coopRaw, pvpRaw, mmoRaw)
```

### Six-component score (per candidate)

| Component | Weight | Formula |
|---|---|---|
| Genre Compatibility | 0.35 | Mean over users of `0.5 × genreFit + 0.5 × tagFit` (top 10 tags only) |
| Collective Playtime | 0.15 | `sum log2(1+hrs)` / poolMax |
| Recency Bonus | 0.10 | max recency across squad / 2.0 |
| Engagement Balance | 0.10 | `1 - CV(per-user hours)`; returns 1 when nobody's played (no dominance possible) |
| Novelty Factor | 0.20 | `1 - mean(game_hours / user_total_hours)` |
| Quality Floor | 0.10 | `metacritic/100` (default 0.7) |

Total × 100 = `matchPercent`.

## Deferred vs PLAN.md

- **6-bucket recency** (2 weeks → never) → **3 buckets** (Steam doesn't give per-game last-played on GetOwnedGames)
- **Completion boost** (×1.3 if playtime > SteamSpy median) → deferred (requires median column)
- **Recently-released boost** (×1.2 if <6 mo) → deferred (requires release date parsing)
- **Geometric mean** for genre compatibility → arithmetic mean (more forgiving, clearer explanation)

## Metadata view split

The algorithm works off `GameMetadataLite` — the minimum fields needed to
score (`genres`, `categories`, `tags`, `metacriticScore`). `GameMetadataFull`
extends it with presentation fields (`name`, `headerImageUrl`, `isFree`)
used only at serialisation time. Both live in `src/lib/algorithm/types.ts`.
The route handler reads the full row, passes `Full` to `buildRecommendation`
which internally strips to `Lite` before calling scoring functions
(`src/lib/algorithm/recommend.ts:67-75`). This keeps the scoring surface
minimal and presentation concerns out of the pure core.

## Test location

All algorithm tests are co-located: `src/lib/algorithm/*.test.ts` (not under `__tests__/`).
This matches the project-wide convention established in Sessions 2-7.

## Familiar↔Novel slider

`/squad/ready` exposes a slider value `∈ [0, 1]` that maps to a weights
override passed to `/api/recommend` and `/api/sessions`. Formula
(`src/app/squad/ready/page.tsx`'s `weightsForFamiliarity`):

```
delta = (slider - 0.5) × 0.15
weights = {
  genreCompatibility: 0.35,
  collectivePlaytime: 0.15 - delta × 0.5,
  recencyBonus:       0.10 - delta × 0.5,
  engagementBalance:  0.10,
  noveltyFactor:      0.20 + delta,
  qualityFloor:       0.10,
}
```

All three positions (0, 0.5, 1) sum to 1.0. Genre + Engagement + Quality are
taste-neutral and don't move with the slider. At `slider = 0.5` the override
equals `DEFAULT_SCORING_WEIGHTS` exactly.

Endpoint validation (both `/api/recommend` and `/api/sessions`): if the
`weights` field is malformed (missing any key, non-number, out of [0,1]),
the whole override is silently dropped and defaults apply — prevents
unnormalised totals from breaking scoring.
