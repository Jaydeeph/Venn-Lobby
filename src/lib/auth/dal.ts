import { cache } from 'react';
import { eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { users, type User } from '@/lib/db/schema';
import { readSessionCookie, type SessionPayload } from './session';

export class AuthError extends Error {
  readonly code = 'UNAUTHORIZED' as const;
  readonly status = 401;
  constructor() {
    super('Not authenticated');
    this.name = 'AuthError';
  }
}

export const getSession = cache(async (): Promise<SessionPayload | null> => {
  return readSessionCookie();
});

export const getCurrentUser = cache(async (): Promise<User | null> => {
  const session = await getSession();
  if (!session) return null;
  const rows = await db.select().from(users).where(eq(users.id, session.userId)).limit(1);
  return rows[0] ?? null;
});

export async function requireSession(): Promise<SessionPayload> {
  const session = await getSession();
  if (!session) throw new AuthError();
  return session;
}

export function isAuthError(err: unknown): err is AuthError {
  return err instanceof AuthError;
}
