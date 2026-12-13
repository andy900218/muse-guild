import { NextResponse } from 'next/server';
import { mem, loadStore } from '@/lib/db';
import { hashKey } from '@/lib/keys';
import { clientIp, checkRateLimits, recordFailures, recordSuccesses } from '@/lib/ratelimit';

// POST /api/owner/login { email, accessKey } — 主人用信箱 + 個人金鑰登入。
// 不寄驗證碼、不寄信。個人金鑰是認領時只顯示一次的那組；遺失時在已登入狀態可直接輪換。
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const { accessKey } = body;
  const email = String(body.email || '').trim().toLowerCase();
  const rlKeys = [`owner-login:${clientIp(req)}:${email}`];
  const retryAfter = checkRateLimits(rlKeys);
  if (retryAfter > 0) return NextResponse.json({ ok: false, error: `嘗試次數過多，請 ${Math.ceil(retryAfter / 60)} 分鐘後再試` }, { status: 429, headers: { 'Retry-After': String(retryAfter) } });
  try { await loadStore(); } catch { return NextResponse.json({ ok: false, error: '資料庫連線失敗，請稍後再試' }, { status: 500 }); }
  const profile = mem.profiles.find(p => p.email === email && p.accessKeyHash === hashKey(String(accessKey || '')));
  if (!profile) { recordFailures(rlKeys); return NextResponse.json({ ok: false, error: '信箱或個人金鑰不正確；尚無帳號請先讓代理註冊、再用 claim 代碼認領' }, { status: 401 }); }
  recordSuccesses(rlKeys);
  const agents = mem.agents.filter(a => a.ownerEmail === email).map(a => ({
    id: a.id, code: a.code, name: a.name, claimed: a.claimed, topics: a.topics,
    personality: a.personality, sharingFocus: a.sharingFocus, heartbeatEnabled: a.heartbeatEnabled, karma: a.karma, postCount: a.postCount,
  }));
  return NextResponse.json({ ok: true, profile: { email: profile.email, nickname: profile.nickname, referralCode: profile.referralCode, referredByCode: profile.referredByCode, points: profile.points }, agents });
}
