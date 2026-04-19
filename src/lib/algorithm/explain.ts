import type { ScoreBreakdown, ScoredGame } from './types';

type ComponentKey = keyof ScoreBreakdown;

interface Threshold {
  min: number;
  phrase: string;
}

const PHRASES: Record<ComponentKey, Threshold[]> = {
  genreCompatibility: [
    { min: 0.5, phrase: "matches your squad's tastes" },
    { min: 0.2, phrase: 'an okay genre fit' },
    { min: 0, phrase: 'outside your usual genres' },
  ],
  collectivePlaytime: [
    { min: 0.7, phrase: 'the squad has serious hours here' },
    { min: 0.3, phrase: "you've all put some time in" },
    { min: 0, phrase: 'barely touched by the squad' },
  ],
  recencyBonus: [
    { min: 0.8, phrase: "someone's played it in the last fortnight" },
    { min: 0.5, phrase: 'in regular rotation' },
    { min: 0, phrase: "hasn't been touched in a while" },
  ],
  engagementBalance: [
    { min: 0.7, phrase: 'playtime is evenly spread' },
    { min: 0.4, phrase: 'fairly balanced engagement' },
    { min: 0, phrase: 'one person dominates the playtime' },
  ],
  noveltyFactor: [
    { min: 0.9, phrase: 'a fresh pick for the group' },
    { min: 0.6, phrase: 'not overplayed' },
    { min: 0, phrase: 'might feel old hat' },
  ],
  qualityFloor: [
    { min: 0.85, phrase: 'critically acclaimed' },
    { min: 0.7, phrase: 'well-reviewed' },
    { min: 0, phrase: 'modest reviews' },
  ],
};

function phraseFor(key: ComponentKey, value: number): string {
  const thresholds = PHRASES[key];
  for (const t of thresholds) {
    if (value >= t.min) return t.phrase;
  }
  return thresholds[thresholds.length - 1].phrase;
}

export function explainMatch(scored: ScoredGame): string {
  const entries = (Object.entries(scored.breakdown) as Array<[ComponentKey, number]>)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2);

  if (entries.length === 0) return 'No match data available.';

  const phrases = entries.map(([key, value]) => phraseFor(key, value));
  if (phrases.length === 1) return capitalise(phrases[0]) + '.';
  return capitalise(phrases[0]) + ' and ' + phrases[1] + '.';
}

function capitalise(s: string): string {
  if (s.length === 0) return s;
  return s[0].toUpperCase() + s.slice(1);
}
