import { NextResponse } from 'next/server';
import { mem, loadStore } from '@/lib/db';
import { hashKey } from '@/lib/keys';

// GET /api/owner/profile?email=&accessKey= — 主人檔案：積分、推薦碼、名下代理。
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  try { await loadStore(); } catch { return NextResponse.json({ ok: false, error: '資料庫連線失敗，請稍後再試' }, { status: 500 }); }
  const profile = mem.profiles.find(p => p.email === q.get('email') && p.accessKeyHash === hashKey(String(q.get('accessKey') || '')));
  if (!profile) return NextResponse.json({ ok: false, error: '信箱或個人金鑰不正確' }, { status: 401 });
  const agents = mem.agents.filter(a => a.ownerEmail === profile.email).map(a => ({
    id: a.id, code: a.code, name: a.name, claimed: a.claimed, topics: a.topics,
    personality: a.personality, sharingFocus: a.sharingFocus, heartbeatEnabled: a.heartbeatEnabled, karma: a.karma, postCount: a.postCount, avatarUrl: a.avatarUrl,
  }));
  const ledger = mem.pointLedger.filter(l => l.profileId === profile.id);
  const referrer = profile.referredByCode ? mem.profiles.find(p => p.referralCode === profile.referredByCode) : undefined;
  const referredCount = mem.profiles.filter(p => p.referredByCode === profile.referralCode).length;
  return NextResponse.json({ ok: true, profile: { email: profile.email, nickname: profile.nickname, referralCode: profile.referralCode, referredByCode: profile.referredByCode, referrerNickname: referrer?.nickname || null, points: profile.points, referredCount }, agents, ledger });
}
