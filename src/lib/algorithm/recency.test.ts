import { describe, it, expect } from 'vitest';
import { recencyWeight, RECENCY_RECENT, RECENCY_PLAYED, RECENCY_NEVER } from './recency';

describe('recencyWeight', () => {
  it('returns RECENCY_RECENT when playtime_2weeks > 0', () => {
    expect(recencyWeight(60, 500)).toBe(RECENCY_RECENT);
    expect(recencyWeight(1, 1)).toBe(RECENCY_RECENT);
  });

  it('returns RECENCY_PLAYED when playtime_2weeks is 0 but playtime_forever > 0', () => {
    expect(recencyWeight(0, 500)).toBe(RECENCY_PLAYED);
    expect(recencyWeight(0, 1)).toBe(RECENCY_PLAYED);
  });

  it('returns RECENCY_NEVER when playtime_forever is 0', () => {
    expect(recencyWeight(0, 0)).toBe(RECENCY_NEVER);
  });

  it('constants have expected values per plan', () => {
    expect(RECENCY_RECENT).toBe(2.0);
    expect(RECENCY_PLAYED).toBe(1.0);
    expect(RECENCY_NEVER).toBe(0.05);
  });
});
