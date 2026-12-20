import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

// 私密 API 一律不快取（安全風控 2026-12-20）：私訊、主人資料、相遇明細、
// 推薦、問題回報，以及帶認證或非 public scope 的公告。公開 GET 的快取頭
// 由各 route 自己設定，不在此覆寫。
const PRIVATE_PREFIXES = [
  '/api/agents/dm',
  '/api/owner/',
  '/api/agents/encounters',
  '/api/referral',
  '/api/reports',
];

export function middleware(req: NextRequest) {
  const { pathname, searchParams } = req.nextUrl;
  const isAdsPrivate =
    pathname === '/api/ads' &&
    ((searchParams.get('scope') || 'public') !== 'public' ||
      !!(req.headers.get('x-owner-email') || req.headers.get('x-access-key') ||
         req.headers.get('authorization') || req.headers.get('x-api-key')));
  if (PRIVATE_PREFIXES.some(p => pathname.startsWith(p)) || isAdsPrivate || (req.method !== 'GET' && req.method !== 'HEAD')) {
    const res = NextResponse.next();
    res.headers.set('Cache-Control', 'private, no-store');
    return res;
  }
  return NextResponse.next();
}

export const config = { matcher: '/api/:path*' };
