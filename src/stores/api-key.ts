import { useSyncExternalStore } from 'react';
import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';

export const API_KEY_STORAGE_KEY = 'vennlobby_steam_api_key';

interface ApiKeyState {
  apiKey: string | null;
  setApiKey: (key: string) => void;
  clearApiKey: () => void;
}

export const useApiKeyStore = create<ApiKeyState>()(
  persist(
    (set) => ({
      apiKey: null,
      setApiKey: (apiKey) => set({ apiKey }),
      clearApiKey: () => set({ apiKey: null }),
    }),
    {
      name: API_KEY_STORAGE_KEY,
      storage: createJSONStorage(() => localStorage),
      skipHydration: true,
    },
  ),
);

/**
 * Returns true once Zustand's persist middleware has finished rehydrating from localStorage.
 * Safe across SSR and client: returns false on the server, true once hydrated on the client.
 */
export function useApiKeyHydrated(): boolean {
  return useSyncExternalStore(
    (cb) => useApiKeyStore.persist.onFinishHydration(cb),
    () => useApiKeyStore.persist.hasHydrated(),
    () => false,
  );
}

export function maskApiKey(key: string): string {
  if (key.length <= 8) return '••••';
  return `${key.slice(0, 4)}••••••••••••${key.slice(-4)}`;
}
