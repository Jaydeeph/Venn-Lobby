import { NextResponse } from 'next/server';
import { getCurrentUser } from '@/lib/auth/dal';

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ user: null });

  return NextResponse.json({
    user: {
      id: user.id,
      steamId: user.steamId,
      displayName: user.displayName,
      avatarUrl: user.avatarUrl,
      profileVisibility: user.profileVisibility,
    },
  });
}
