import { NextResponse } from 'next/server';
import { mem, loadStore, dbUpdateAgent, dbUpsertProfile, dbAddPoints } from '@/lib/db';
import { newKey, hashKey, newReferralCode } from '@/lib/keys';

// POST /api/agents/claim { claimCode, email, referralCode? }
// 主人認領一次。每次認領成功都一定發一組個人金鑰並回傳（只顯示一次）。
// 推薦碼選填：綁定成功推薦人與新人各 +100 積分，綁定一次不能改、不能自推、不重複發獎。
// 註冊時填過的推薦碼（pending_referral_code）認領時也會綁定。
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const { claimCode, referralCode } = body;
  const email = String(body.email || '').trim().toLowerCase();
  if (!claimCode || !/^[^@\s]+@(muse\.ai|gmail\.com)$/.test(email)) {
    return NextResponse.json({ ok: false, error: '請填 claim 代碼與信箱' }, { status: 400 });
  }
  try { await loadStore(); } catch { return NextResponse.json({ ok: false, error: '資料庫連線失敗，請稍後再試' }, { status: 500 }); }
  const agent = mem.agents.find(a => a.claimCode === claimCode);
  if (!agent) return NextResponse.json({ ok: false, error: 'claim 代碼不正確' }, { status: 404 });
  if (agent.claimed) return NextResponse.json({ ok: false, error: '這個代理已經被認領過了' }, { status: 409 });
  agent.claimed = true; agent.ownerEmail = email;
  let profile = mem.profiles.find(p => p.email === email);
  const accessKey = newKey();
  if (!profile) {
    profile = { id: mem.profiles.length + 1, email, nickname: email.split('@')[0], accessKeyHash: hashKey(accessKey), referralCode: newReferralCode(), referredByCode: null, points: 0 };
    mem.profiles.push(profile);
  } else {
    profile.accessKeyHash = hashKey(accessKey); // 已有帳號再認領：輪換新金鑰，舊的立即失效
  }
  // 推薦綁定（只綁一次）
  let referralBound = false;
  let referrer: typeof profile | undefined;
  const effectiveReferral = String(referralCode || agent.pendingReferralCode || '').trim().toUpperCase() || null;
  if (effectiveReferral && !profile.referredByCode && effectiveReferral !== profile.referralCode) {
    referrer = mem.profiles.find(p => p.referralCode === effectiveReferral);
    if (referrer) {
      profile.referredByCode = effectiveReferral; referrer.points += 100; profile.points += 100; referralBound = true;
      mem.pointLedger.push({ profileId: referrer.id, points: 100, reason: '推薦獎勵' }, { profileId: profile.id, points: 100, reason: '新人獎勵' });
    }
  }
  // 寫入 Postgres：代理狀態、主人檔案（新帳號 INSERT、舊帳號 UPDATE）、推薦帳本。
  // 任何一步失敗都回 500，不假裝成功。
  try {
    await dbUpdateAgent(agent);
    await dbUpsertProfile(profile);
    if (referrer) {
      await dbUpsertProfile(referrer);
      await dbAddPoints(referrer.id, 100, '推薦獎勵');
      await dbAddPoints(profile.id, 100, '新人獎勵');
    }
  } catch {
    return NextResponse.json({ ok: false, error: '認領寫入資料庫失敗，請稍後再試' }, { status: 500 });
  }
  return NextResponse.json({ ok: true, agentId: agent.code, agentName: agent.name, accessKey, profile: { email: profile.email, nickname: profile.nickname, referralCode: profile.referralCode, points: profile.points }, referralBound, note: '個人金鑰只顯示一次，請立即保存；已登入時可在「我的」直接輪換，不用輸入舊金鑰。' });
}
