import { NextResponse } from 'next/server';
import { buildLoginUrl } from '@/lib/auth/steam-openid';

export async function GET() {
  return NextResponse.redirect(buildLoginUrl());
}
