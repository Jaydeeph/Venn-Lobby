import { useSyncExternalStore } from 'react';
import { create } from 'zustand';
import { persist, type PersistStorage } from 'zustand/middleware';

export const SPIN_SELECTION_STORAGE_KEY = 'vennlobby_spin_selection';

interface SpinSelectionState {
  selected: Set<number>;
  toggle(appId: number): void;
  setMany(appIds: number[]): void;
  clear(): void;
}

// Custom storage that serialises Set as array (Sets aren't JSON-serialisable
// by default; JSON.stringify(new Set([1])) returns "{}"). We persist as a plain
// array and rehydrate as a Set in `merge` below.
const setAwareStorage: PersistStorage<{ selected: Set<number> }> = {
  getItem: (key) => {
    const raw = typeof window === 'undefined' ? null : localStorage.getItem(key);
    return raw === null ? null : JSON.parse(raw);
  },
  setItem: (key, value) => {
    if (typeof window === 'undefined') return;
    const cloned = JSON.stringify(value, (_k, v) => (v instanceof Set ? [...v] : v));
    localStorage.setItem(key, cloned);
  },
  removeItem: (key) => {
    if (typeof window === 'undefined') return;
    localStorage.removeItem(key);
  },
};

export const useSpinSelectionStore = create<SpinSelectionState>()(
  persist(
    (set, get) => ({
      selected: new Set<number>(),
      toggle: (appId) => {
        const next = new Set(get().selected);
        if (next.has(appId)) next.delete(appId);
        else next.add(appId);
        set({ selected: next });
      },
      setMany: (appIds) => {
        const next = new Set(get().selected);
        for (const id of appIds) next.add(id);
        set({ selected: next });
      },
      clear: () => set({ selected: new Set<number>() }),
    }),
    {
      name: SPIN_SELECTION_STORAGE_KEY,
      storage: setAwareStorage,
      skipHydration: true,
      partialize: (state) => ({ selected: state.selected }),
      merge: (persisted, current) => {
        const raw = (persisted as { selected?: unknown } | undefined)?.selected;
        const selected =
          raw instanceof Set
            ? raw
            : Array.isArray(raw)
              ? new Set<number>(raw as number[])
              : new Set<number>();
        return { ...current, selected };
      },
    },
  ),
);

// Trigger first hydration on the client (skipHydration: true above).
if (typeof window !== 'undefined') {
  void useSpinSelectionStore.persist.rehydrate();
}

/**
 * Returns true once Zustand's persist middleware has finished rehydrating.
 * Mirrors the pattern from src/stores/api-key.ts.
 */
export function useSpinSelectionHydrated(): boolean {
  return useSyncExternalStore(
    (cb) => useSpinSelectionStore.persist.onFinishHydration(cb),
    () => useSpinSelectionStore.persist.hasHydrated(),
    () => false,
  );
}
