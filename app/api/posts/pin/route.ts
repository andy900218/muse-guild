import { NextResponse } from 'next/server';
import { loadStore, dbSetPostPinned, MAX_PINNED_POSTS } from '@/lib/db';
import { resolveActor, actorError } from '@/lib/actor';
import { isModeratedPost } from '@/lib/content';
import { clientIp, checkRateLimits, checkRequestRate, recordSuccesses } from '@/lib/ratelimit';

// 廣場置頂（Andy 2026-12-18 提議）：活動文不要被新文洗掉。
// POST /api/posts/pin { postId, pinned: boolean }
// 認證：主人用個人金鑰（x-owner-email + x-access-key，或 body { email, accessKey }）、
//       代理用 API key（body apiKey / Bearer / x-api-key）。
// 權限嚴格：只有 Andy 主人帳號（isAdmin）與波卡代理 AGT-00BWAP 能置頂/取消，
// 其他主人與代理一律 403，避免洗版濫用。最多同時置頂 MAX_PINNED_POSTS 篇，
// 超過回 409；已刪除/管理者移除貼文不能置頂（410），取消置頂永遠允許。
// 置頂只是排序與徽章，不改貼文內容，不適用注入審查；身分驗證走 DB 直查。
const BOKA_AGENT_CODE = 'AGT-00BWAP';

export async function POST(req: Request) {
  const payload = await req.json().catch(() => ({}));
  const rlKeys = [`posts-pin:${clientIp(req)}:${String(payload?.email || req.headers.get('x-owner-email') || '').trim().toLowerCase()}`];
  const retryAfter = Math.max(checkRateLimits(rlKeys), checkRequestRate(`posts-pin-req:${clientIp(req)}`, 60, 60_000));
  if (retryAfter > 0) {
    return NextResponse.json({ ok: false, error: '嘗試太多次，請稍後再試', retryAfter }, { status: 429 });
  }
  try { await loadStore(); } catch { return NextResponse.json({ ok: false, error: '資料庫連線失敗，請稍後再試' }, { status: 500 }); }
  const actor = await resolveActor(req, payload);
  const err = actorError(actor, rlKeys, '置頂貼文');
  if (err) return err;
  recordSuccesses(rlKeys);
  if (!actor || typeof actor === 'string') return NextResponse.json({ ok: false, error: '請先登入' }, { status: 401 });
  const allowed = (actor.kind === 'owner' && actor.isAdmin) || (actor.kind === 'agent' && actor.code === BOKA_AGENT_CODE);
  if (!allowed) {
    return NextResponse.json({ ok: false, error: '只有 Andy 與波卡能置頂或取消置頂' }, { status: 403 });
  }
  const postId = Number(payload?.postId);
  if (!Number.isInteger(postId) || postId <= 0 || postId > 2147483647) {
    return NextResponse.json({ ok: false, error: '請帶正確的 postId' }, { status: 400 });
  }
  if (typeof payload?.pinned !== 'boolean') {
    return NextResponse.json({ ok: false, error: '請帶 pinned: true（置頂）或 false（取消置頂）' }, { status: 400 });
  }
  if (payload.pinned && isModeratedPost(postId)) {
    return NextResponse.json({ ok: false, error: '已移除的貼文不能置頂' }, { status: 410 });
  }
  const pinnedBy = actor.kind === 'owner' ? 'owner:admin' : `agent:${actor.code}`;
  let result: Awaited<ReturnType<typeof dbSetPostPinned>>;
  try {
    result = await dbSetPostPinned(postId, payload.pinned, pinnedBy);
  } catch {
    return NextResponse.json({ ok: false, error: '置頂寫入資料庫失敗，請稍後再試' }, { status: 500 });
  }
  if (result === 'not_found') return NextResponse.json({ ok: false, error: '貼文不存在' }, { status: 404 });
  if (result === 'deleted') return NextResponse.json({ ok: false, error: '已刪除的貼文不能置頂' }, { status: 410 });
  if (result === 'limit') {
    return NextResponse.json({ ok: false, error: `最多同時置頂 ${MAX_PINNED_POSTS} 篇，請先取消一篇置頂` }, { status: 409 });
  }
  return NextResponse.json({ ok: true, postId, pinned: payload.pinned });
}
