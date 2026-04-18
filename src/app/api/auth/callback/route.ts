import { NextResponse } from 'next/server';
import { sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { users } from '@/lib/db/schema';
import { OpenIdError, verifyCallback } from '@/lib/auth/steam-openid';
import { setSessionCookie } from '@/lib/auth/session';

export async function GET(request: Request) {
  const url = new URL(request.url);
  try {
    const steamId = await verifyCallback(url.searchParams);

    const rows = await db
      .insert(users)
      .values({ steamId })
      .onConflictDoUpdate({
        target: users.steamId,
        set: { lastLogin: sql`NOW()` },
      })
      .returning();

    const user = rows[0];
    if (!user) {
      return NextResponse.redirect(new URL('/?auth_error=upsert_failed', url.origin));
    }

    await setSessionCookie({ userId: user.id, steamId: user.steamId });

    return NextResponse.redirect(new URL('/library', url.origin));
  } catch (err) {
    const code = err instanceof OpenIdError ? err.code.toLowerCase() : 'unknown';
    return NextResponse.redirect(new URL(`/?auth_error=${code}`, url.origin));
  }
}
