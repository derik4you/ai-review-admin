import { NextResponse } from 'next/server';
import { clearSessionCookie } from '@/lib/auth';

export async function GET(request: Request) {
  const isPrefetch =
    request.headers.get('next-router-prefetch') !== null ||
    request.headers.get('purpose') === 'prefetch' ||
    request.headers.get('sec-purpose')?.includes('prefetch');

  if (!isPrefetch) {
    clearSessionCookie();
  }

  const url = new URL('/login', request.url);
  return NextResponse.redirect(url);
}

export async function POST() {
  clearSessionCookie();
  return NextResponse.json({ success: true });
}
