import { describe, it, expect } from 'vitest';
import {
  MULTIPLAYER_CATEGORY_IDS,
  COOP_CATEGORY_IDS,
  PVP_CATEGORY_IDS,
  MMO_TAG_NAME,
  isMultiplayer,
  classifyMode,
} from './multiplayer';

describe('multiplayer constants', () => {
  it('MULTIPLAYER_CATEGORY_IDS matches the plan', () => {
    expect([...MULTIPLAYER_CATEGORY_IDS].sort((a, b) => a - b)).toEqual(
      [1, 9, 27, 36, 37, 38, 39, 49],
    );
  });

  it('COOP_CATEGORY_IDS is {9, 38, 39}', () => {
    expect([...COOP_CATEGORY_IDS].sort((a, b) => a - b)).toEqual([9, 38, 39]);
  });

  it('PVP_CATEGORY_IDS is {36, 49}', () => {
    expect([...PVP_CATEGORY_IDS].sort((a, b) => a - b)).toEqual([36, 49]);
  });

  it('MMO_TAG_NAME is "Massively Multiplayer"', () => {
    expect(MMO_TAG_NAME).toBe('Massively Multiplayer');
  });
});

describe('isMultiplayer', () => {
  it('returns true when at least one multiplayer category id is present', () => {
    expect(isMultiplayer([{ id: 1, description: 'Multi-player' }])).toBe(true);
    expect(isMultiplayer([{ id: 9, description: 'Co-op' }])).toBe(true);
    expect(
      isMultiplayer([
        { id: 2, description: 'Single-player' },
        { id: 36, description: 'Online PvP' },
      ]),
    ).toBe(true);
  });

  it('returns false when no multiplayer category present', () => {
    expect(isMultiplayer([{ id: 2, description: 'Single-player' }])).toBe(false);
    expect(isMultiplayer([])).toBe(false);
  });
});

describe('classifyMode', () => {
  it('detects co-op from categories 9, 38, 39', () => {
    expect(classifyMode([{ id: 9, description: 'Co-op' }], [])).toEqual({
      coop: true,
      pvp: false,
      mmo: false,
    });
    expect(classifyMode([{ id: 38, description: 'Online Co-op' }], [])).toEqual({
      coop: true,
      pvp: false,
      mmo: false,
    });
  });

  it('detects pvp from categories 36, 49', () => {
    expect(classifyMode([{ id: 36, description: 'Online PvP' }], [])).toEqual({
      coop: false,
      pvp: true,
      mmo: false,
    });
    expect(classifyMode([{ id: 49, description: 'PvP' }], [])).toEqual({
      coop: false,
      pvp: true,
      mmo: false,
    });
  });

  it('detects mmo from "Massively Multiplayer" SteamSpy tag', () => {
    expect(
      classifyMode([], [{ name: 'Massively Multiplayer', count: 5000 }]),
    ).toEqual({ coop: false, pvp: false, mmo: true });
  });

  it('can flag multiple modes simultaneously', () => {
    expect(
      classifyMode(
        [
          { id: 9, description: 'Co-op' },
          { id: 36, description: 'Online PvP' },
        ],
        [{ name: 'Massively Multiplayer', count: 3000 }],
      ),
    ).toEqual({ coop: true, pvp: true, mmo: true });
  });

  it('returns all-false when no relevant signals', () => {
    expect(classifyMode([{ id: 1, description: 'Multi-player' }], [])).toEqual({
      coop: false,
      pvp: false,
      mmo: false,
    });
  });
});
