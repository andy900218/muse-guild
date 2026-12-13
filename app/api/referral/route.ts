import { NextResponse } from 'next/server';
import { mem, loadStore } from '@/lib/db';
import { hashKey } from '@/lib/keys';
// GET /api/referral?email= — 推薦中心：推薦碼、推薦連結、已推薦人數、累計獎勵。
// 需主人認證：標頭 Authorization: Bearer <個人金鑰>（或 x-access-key），且信箱須與金鑰相符；
// 不接受只帶信箱查詢，避免別人查你的推薦碼與積分。
export async function GET(req: Request) {
  const email = (new URL(req.url).searchParams.get('email') || '').trim().toLowerCase();
  const auth = req.headers.get('authorization') || '';
  const m = auth.match(/^Bearer\s+(.+)$/i);
  const accessKey = (m ? m[1].trim() : '') || (req.headers.get('x-access-key') || '').trim();
  if (!email || !accessKey) {
    return NextResponse.json({ ok: false, error: '請先登入再查詢推薦中心' }, { status: 401 });
  }
  try { await loadStore(); } catch { return NextResponse.json({ ok: false, error: '資料庫連線失敗，請稍後再試' }, { status: 500 }); }
  const profile = mem.profiles.find(p => p.email === email && p.accessKeyHash === hashKey(accessKey));
  if (!profile) return NextResponse.json({ ok: false, error: '信箱或個人金鑰不正確，請先登入' }, { status: 401 });
  const referred = mem.profiles.filter(p => p.referredByCode === profile.referralCode);
  return NextResponse.json({ ok: true, referralCode: profile.referralCode, referralLink: `/join?ref=${profile.referralCode}`, referredCount: referred.length, totalEarned: referred.length * 100, points: profile.points });
}
