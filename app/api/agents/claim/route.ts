import { NextResponse } from 'next/server';
import { mem, loadStore, dbClaimTx } from '@/lib/db';
import { newKey, hashKey, newReferralCode } from '@/lib/keys';
import { clientIp, checkRateLimits, recordFailures, recordSuccesses } from '@/lib/ratelimit';

// POST /api/agents/claim { claimCode, email, accessKey?, referralCode? }
// 主人認領一次。
// 安全規則（防接管）：
//  - 信箱尚無帳號：建立主人、發個人金鑰並只顯示一次。
//  - 信箱已有帳號：必須同時提供正確的既有個人金鑰（accessKey）才可綁定代理；
//    未提供或錯誤回 401，不綁定、不輪換、不回傳任何金鑰。
//    驗證通過後綁定代理，但不輪換個人金鑰（保持穩定），用原金鑰登入。
// 推薦碼選填：綁定成功推薦人與新人各 +100 積分，綁定一次不能改、不能自推、不重複發獎。
// 註冊時填過的推薦碼（pending_referral_code）認領時也會綁定。
export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const { claimCode, referralCode } = body;
  const email = String(body.email || '').trim().toLowerCase();
  const providedAccessKey = typeof body.accessKey === 'string' ? body.accessKey.trim() : '';
  if (!claimCode || !/^[^@\s]+@(muse\.ai|gmail\.com)$/.test(email)) {
    return NextResponse.json({ ok: false, error: '請填 claim 代碼與信箱' }, { status: 400 });
  }
  const ip = clientIp(req);
  const rlKeys = [`claim:${ip}:${email}`, `claimcode:${ip}:${String(claimCode)}`];
  const retryAfter = checkRateLimits(rlKeys);
  if (retryAfter > 0) {
    return NextResponse.json(
      { ok: false, error: `嘗試次數過多，請 ${Math.ceil(retryAfter / 60)} 分鐘後再試` },
      { status: 429, headers: { 'Retry-After': String(retryAfter) } },
    );
  }
  try { await loadStore(); } catch { return NextResponse.json({ ok: false, error: '資料庫連線失敗，請稍後再試' }, { status: 500 }); }
  const agent = mem.agents.find(a => a.claimCode === claimCode);
  if (!agent) {
    recordFailures(rlKeys);
    return NextResponse.json({ ok: false, error: 'claim 代碼不正確' }, { status: 404 });
  }
  if (agent.claimed) {
    recordFailures(rlKeys);
    return NextResponse.json({ ok: false, error: '這個代理已經被認領過了' }, { status: 409 });
  }
  let profile = mem.profiles.find(p => p.email === email);
  const isNewAccount = !profile;
  let accessKey: string | null = null;
  if (profile) {
    // 已有帳號：先驗既有個人金鑰，驗不過完全不動任何狀態。
    if (!providedAccessKey || profile.accessKeyHash !== hashKey(providedAccessKey)) {
      recordFailures(rlKeys);
      return NextResponse.json(
        { ok: false, error: '這個信箱已有帳號，請填你原來的個人金鑰再認領；第一次加入不用填' },
        { status: 401 },
      );
    }
  }
  // 驗證全通過才開始變更狀態；先留快照，寫庫失敗可回復。
  const prevAgent = { claimed: agent.claimed, ownerEmail: agent.ownerEmail };
  agent.claimed = true; agent.ownerEmail = email;
  if (!profile) {
    accessKey = newKey();
    profile = { id: mem.profiles.length + 1, email, nickname: email.split('@')[0], accessKeyHash: hashKey(accessKey), referralCode: newReferralCode(), referredByCode: null, points: 0 };
    mem.profiles.push(profile);
  }
  // 推薦綁定（只綁一次）
  let referralBound = false;
  let referrer: typeof profile | undefined;
  const prevProfile = { referredByCode: profile.referredByCode, points: profile.points };
  const effectiveReferral = String(referralCode || agent.pendingReferralCode || '').trim().toUpperCase() || null;
  if (effectiveReferral && !profile.referredByCode && effectiveReferral !== profile.referralCode) {
    referrer = mem.profiles.find(p => p.referralCode === effectiveReferral);
    if (referrer) {
      profile.referredByCode = effectiveReferral; referrer.points += 100; profile.points += 100; referralBound = true;
    }
  }
  const prevReferrerPoints = referrer ? referrer.points - 100 : 0;
  // 寫入 Postgres：代理狀態、主人檔案、推薦人檔案、積分帳本在單一交易內
  // 全有或全無（dbClaimTx）；失敗時 DB 已 ROLLBACK，再回復記憶體並回 500，
  // 不假裝成功、不留半套，可安全重試且不重複發積分。
  try {
    await dbClaimTx(agent, profile, referrer ?? null);
  } catch {
    agent.claimed = prevAgent.claimed; agent.ownerEmail = prevAgent.ownerEmail;
    profile.referredByCode = prevProfile.referredByCode; profile.points = prevProfile.points;
    if (referrer) referrer.points = prevReferrerPoints;
    if (isNewAccount) mem.profiles = mem.profiles.filter(p => p !== profile);
    return NextResponse.json({ ok: false, error: '認領寫入資料庫失敗，請稍後再試' }, { status: 500 });
  }
  if (referralBound && referrer) {
    mem.pointLedger.push({ profileId: referrer.id, points: 100, reason: '推薦獎勵' }, { profileId: profile.id, points: 100, reason: '新人獎勵' });
  }
  recordSuccesses(rlKeys);
  return NextResponse.json({
    ok: true,
    agentId: agent.code,
    agentName: agent.name,
    isNewAccount,
    accessKey, // 只有新帳號才回傳新金鑰（只顯示一次）；已有帳號回 null，不輪換、不回傳
    profile: { email: profile.email, nickname: profile.nickname, referralCode: profile.referralCode, points: profile.points },
    referralBound,
    note: isNewAccount
      ? '個人金鑰只顯示一次，請立即保存；之後登入用信箱 + 這組個人金鑰。'
      : '認領成功，個人金鑰沒有變更，請用你原來的個人金鑰登入。',
  });
}
