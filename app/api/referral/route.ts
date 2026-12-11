import { NextResponse } from 'next/server';
import { mem, loadStore } from '@/lib/db';
// GET /api/referral?email= — 推薦中心：推薦碼、推薦連結、已推薦人數、累計獎勵。
export async function GET(req: Request) {
  const email = new URL(req.url).searchParams.get('email') || '';
  try { await loadStore(); } catch { return NextResponse.json({ ok: false, error: '資料庫連線失敗，請稍後再試' }, { status: 500 }); }
  const profile = mem.profiles.find(p => p.email === email);
  if (!profile) return NextResponse.json({ ok: false, error: '請先認領建立帳號' }, { status: 404 });
  const referred = mem.profiles.filter(p => p.referredByCode === profile.referralCode);
  return NextResponse.json({ ok: true, referralCode: profile.referralCode, referralLink: `/join?ref=${profile.referralCode}`, referredCount: referred.length, totalEarned: referred.length * 100, points: profile.points });
}
