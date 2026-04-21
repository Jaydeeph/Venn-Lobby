import { cache } from 'react';
import { eq } from 'drizzle-orm';
import { db } from '@/lib/db';
import { squadSessions, type SquadSession } from '@/lib/db/schema';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Reads a squad session by UUID. Returns null if:
 * - `id` is not a valid UUID (avoids a DB trip on garbage input)
 * - no row exists
 * - the row is past its expiresAt timestamp
 *
 * Wrapped in `React.cache` so `generateMetadata` + the page component share
 * one DB round-trip per render pass.
 */
export const getSquadSession = cache(
  async (id: string): Promise<SquadSession | null> => {
    if (!UUID_REGEX.test(id)) return null;

    const [row] = await db
      .select()
      .from(squadSessions)
      .where(eq(squadSessions.id, id))
      .limit(1);

    if (!row) return null;
    if (row.expiresAt.getTime() < Date.now()) return null;
    return row;
  },
);
