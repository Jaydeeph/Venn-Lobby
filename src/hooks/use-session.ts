'use client';

import { useQuery, type UseQueryResult } from '@tanstack/react-query';

export interface SessionUser {
  id: number;
  steamId: string;
  displayName: string | null;
  avatarUrl: string | null;
  profileVisibility: number | null;
}

export interface SessionResponse {
  user: SessionUser | null;
}

export function useSession(): UseQueryResult<SessionResponse, Error> {
  return useQuery<SessionResponse, Error>({
    queryKey: ['auth', 'session'],
    queryFn: async () => {
      const res = await fetch('/api/auth/session');
      if (!res.ok) throw new Error(`Failed to fetch session (${res.status})`);
      return (await res.json()) as SessionResponse;
    },
    staleTime: 60 * 1000,
  });
}
