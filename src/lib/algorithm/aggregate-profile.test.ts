import { describe, it, expect } from 'vitest';
import { buildAggregateProfile } from './aggregate-profile';
import type { PreferenceProfile } from './types';

function profile(p: Partial<PreferenceProfile> = {}): PreferenceProfile {
  return {
    genreAffinity: {},
    tagAffinity: {},
    multiplayerMode: { coop: 0, pvp: 0, mmo: 0 },
    ...p,
  };
}

describe('buildAggregateProfile', () => {
  it('returns an empty profile when given no profiles', () => {
    const out = buildAggregateProfile([]);
    expect(out.genreAffinity).toEqual({});
    expect(out.tagAffinity).toEqual({});
    expect(out.multiplayerMode).toEqual({ coop: 0, pvp: 0, mmo: 0 });
  });

  it('returns the single profile renormalised when given one', () => {
    const p = profile({
      genreAffinity: { Action: 0.6, RPG: 0.4 },
      tagAffinity: { 'Co-op': 1 },
      multiplayerMode: { coop: 1, pvp: 0, mmo: 0 },
    });
    const out = buildAggregateProfile([p]);
    expect(out.genreAffinity).toEqual({ Action: 0.6, RPG: 0.4 });
    expect(out.tagAffinity).toEqual({ 'Co-op': 1 });
    expect(out.multiplayerMode).toEqual({ coop: 1, pvp: 0, mmo: 0 });
  });

  it('averages disjoint genre keys and renormalises', () => {
    const a = profile({ genreAffinity: { Action: 1 } });
    const b = profile({ genreAffinity: { RPG: 1 } });
    const out = buildAggregateProfile([a, b]);
    // Mean of {Action:1, RPG:0} and {Action:0, RPG:1} = {Action:0.5, RPG:0.5}.
    // Sum = 1.0 → renormalise is a no-op.
    expect(out.genreAffinity.Action).toBeCloseTo(0.5);
    expect(out.genreAffinity.RPG).toBeCloseTo(0.5);
  });

  it('averages overlapping keys', () => {
    const a = profile({ genreAffinity: { Action: 0.8, RPG: 0.2 } });
    const b = profile({ genreAffinity: { Action: 0.4, RPG: 0.6 } });
    const out = buildAggregateProfile([a, b]);
    expect(out.genreAffinity.Action).toBeCloseTo(0.6);
    expect(out.genreAffinity.RPG).toBeCloseTo(0.4);
  });

  it('skips users with empty genre profiles for renormalisation', () => {
    const a = profile({ genreAffinity: { Action: 1 } });
    const b = profile({ genreAffinity: {} });
    const out = buildAggregateProfile([a, b]);
    // Mean is {Action: 0.5}, sum=0.5, renormalised = {Action: 1}.
    expect(out.genreAffinity.Action).toBeCloseTo(1);
  });

  it('renormalises tag affinity independently of genre affinity', () => {
    const a = profile({
      genreAffinity: { Action: 1 },
      tagAffinity: { 'Open World': 0.5, FPS: 0.5 },
    });
    const out = buildAggregateProfile([a]);
    expect(out.tagAffinity['Open World']).toBeCloseTo(0.5);
    expect(out.tagAffinity.FPS).toBeCloseTo(0.5);
  });

  it('averages multiplayerMode element-wise without renormalising', () => {
    const a = profile({ multiplayerMode: { coop: 1, pvp: 0, mmo: 0 } });
    const b = profile({ multiplayerMode: { coop: 0, pvp: 1, mmo: 0 } });
    const out = buildAggregateProfile([a, b]);
    expect(out.multiplayerMode.coop).toBeCloseTo(0.5);
    expect(out.multiplayerMode.pvp).toBeCloseTo(0.5);
    expect(out.multiplayerMode.mmo).toBe(0);
  });
});
