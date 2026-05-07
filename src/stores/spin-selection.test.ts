// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import { useSpinSelectionStore, SPIN_SELECTION_STORAGE_KEY } from './spin-selection';

beforeEach(() => {
  localStorage.clear();
  useSpinSelectionStore.setState({ selected: new Set<number>() }, false);
});

describe('useSpinSelectionStore', () => {
  it('starts empty', () => {
    expect(useSpinSelectionStore.getState().selected.size).toBe(0);
  });

  it('toggle adds an appId when absent', () => {
    useSpinSelectionStore.getState().toggle(440);
    expect(useSpinSelectionStore.getState().selected.has(440)).toBe(true);
  });

  it('toggle removes an appId when present', () => {
    useSpinSelectionStore.getState().toggle(440);
    useSpinSelectionStore.getState().toggle(440);
    expect(useSpinSelectionStore.getState().selected.has(440)).toBe(false);
  });

  it('setMany unions ids into the selection (additive)', () => {
    useSpinSelectionStore.getState().toggle(440);
    useSpinSelectionStore.getState().setMany([730, 570, 440]);
    const sel = useSpinSelectionStore.getState().selected;
    expect([...sel].sort((a, b) => a - b)).toEqual([440, 570, 730]);
  });

  it('clear empties the selection', () => {
    useSpinSelectionStore.getState().setMany([1, 2, 3]);
    useSpinSelectionStore.getState().clear();
    expect(useSpinSelectionStore.getState().selected.size).toBe(0);
  });

  it('produces a new Set instance on toggle (referential change)', () => {
    const before = useSpinSelectionStore.getState().selected;
    useSpinSelectionStore.getState().toggle(1);
    const after = useSpinSelectionStore.getState().selected;
    expect(after).not.toBe(before);
  });

  it('persists selection to localStorage as an array', () => {
    useSpinSelectionStore.getState().setMany([440, 730]);
    const raw = localStorage.getItem(SPIN_SELECTION_STORAGE_KEY);
    expect(raw).not.toBeNull();
    const parsed = JSON.parse(raw!);
    expect(Array.isArray(parsed.state.selected)).toBe(true);
    expect((parsed.state.selected as number[]).sort((a, b) => a - b)).toEqual([440, 730]);
  });

  it('rehydrates a Set from a stored array', () => {
    localStorage.setItem(
      SPIN_SELECTION_STORAGE_KEY,
      JSON.stringify({ state: { selected: [440, 730] }, version: 0 }),
    );
    useSpinSelectionStore.persist.rehydrate();
    const sel = useSpinSelectionStore.getState().selected;
    expect(sel instanceof Set).toBe(true);
    expect([...sel].sort((a, b) => a - b)).toEqual([440, 730]);
  });

  it('does not throw when localStorage.setItem throws (e.g. quota exceeded)', () => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = () => {
      throw new Error('QuotaExceededError');
    };
    try {
      expect(() => useSpinSelectionStore.getState().setMany([1, 2, 3])).not.toThrow();
      // The in-memory state still updated.
      expect(useSpinSelectionStore.getState().selected.size).toBe(3);
    } finally {
      Storage.prototype.setItem = original;
    }
  });

  it('falls back to empty selection when localStorage value is corrupt JSON', () => {
    localStorage.setItem(SPIN_SELECTION_STORAGE_KEY, '{not valid json');
    // Should not throw on rehydrate.
    expect(() => useSpinSelectionStore.persist.rehydrate()).not.toThrow();
    expect(useSpinSelectionStore.getState().selected.size).toBe(0);
  });
});
