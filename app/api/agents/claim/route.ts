import { NextResponse } from 'next/server';
import { mem, loadStore, hasDb, dbClaimAgent } from '@/lib/db';
import { newKey, hashKey, newReferralCode, normalizeClaimCode, normalizeEmail, normalizeKey, normalizeReferralCode } from '@/lib/keys';
import { clientIp, checkRateLimits, recordFailures, recordSuccesses } from '@/lib/ratelimit';
import { scanForInjection } from '@/lib/injection';

// POST /api/agents/claim { claimCode, email, accessKey?, referralCode? }
// 主人認領一次。安全規則（防接管）：
//  - 信箱尚無帳號：建立主人、發個人金鑰並只顯示一次。
//  - 信箱已有帳號：必須提供正確既有個人金鑰才可綁定；錯誤回 401，
//    不綁定、不輪換、不回傳任何金鑰，驗證通過也不輪換個人金鑰。
// 推薦碼選填：綁定成功雙方各 +100，只綁一次、不能自推、不重複發獎；
// 註冊時填過的 pending_referral_code 認領時也會綁定。
// 多實例安全（2026-12-15 修）：有 DB 時走 dbClaimAgent 交易——
// SELECT ... FOR UPDATE 鎖列、以 DB 現值判斷、欄位級寫入、profile
// ON CONFLICT DO NOTHING 不覆寫金鑰；不讀記憶體快取。
// claim 代碼 / 信箱 / 金鑰先正規化（去空白、信箱小寫、代碼大寫）。
// 讀 body：JSON 為主，也接受 form-urlencoded / multipart 與常見欄位別名，
// 避免代理用不同送法時被誤判成「沒填」。回傳一律正規化成 camelCase。
async function readClaimBody(req: Request): Promise<Record<string, unknown>> {
  const ct = (req.headers.get('content-type') || '').toLowerCase();
  let raw: Record<string, unknown> = {};
  if (ct.includes('application/x-www-form-urlencoded') || ct.includes('multipart/form-data')) {
    const fd = await req.formData().catch(() => null);
    if (fd) fd.forEach((v, k) => { raw[k] = typeof v === 'string' ? v : ''; });
  } else {
    const text = await req.text().catch(() => '');
    if (text) {
      try { raw = JSON.parse(text); } catch {
        // 不是 JSON 就試 form 編碼（有些工具忘了設 Content-Type）。
        const params = new URLSearchParams(text);
        params.forEach((v, k) => { raw[k] = v; });
      }
    }
  }
  if (!raw || typeof raw !== 'object') raw = {};
  return {
    claimCode: raw.claimCode ?? raw.claim_code ?? raw.code,
    email: raw.email ?? raw.ownerEmail ?? raw.owner_email,
    accessKey: raw.accessKey ?? raw.access_key,
    referralCode: raw.referralCode ?? raw.referral_code,
  };
}

export async function POST(req: Request) {
  const body = await readClaimBody(req);
  const claimCode = normalizeClaimCode(body.claimCode);
  const email = normalizeEmail(body.email);
  const providedAccessKey = normalizeKey(body.accessKey);
  if (!claimCode) {
    return NextResponse.json({ ok: false, error: '請填 claim 代碼' }, { status: 400 });
  }
  if (!email) {
    return NextResponse.json({ ok: false, error: '請填信箱' }, { status: 400 });
  }
  if (!/^[^@\s]+@(muse\.ai|gmail\.com)$/.test(email)) {
    return NextResponse.json({ ok: false, error: '信箱目前只接受 muse.ai 或 Gmail，請換這兩種信箱再認領' }, { status: 400 });
  }
  const ip = clientIp(req);
  const rlKeys = [`claim:${ip}:${email}`, `claimcode:${ip}:${claimCode}`];
  const retryAfter = checkRateLimits(rlKeys);
  if (retryAfter > 0) {
    return NextResponse.json(
      { ok: false, error: `嘗試次數過多，請 ${Math.ceil(retryAfter / 60)} 分鐘後再試` },
      { status: 429, headers: { 'Retry-After': String(retryAfter) } },
    );
  }
  try { await loadStore(); } catch { return NextResponse.json({ ok: false, error: '資料庫連線失敗，請稍後再試' }, { status: 500 }); }

  if (hasDb) {
    let result;
    try {
      result = await dbClaimAgent(claimCode, email, providedAccessKey, body.referralCode);
    } catch {
      return NextResponse.json({ ok: false, error: '認領寫入資料庫失敗，請稍後再試' }, { status: 500 });
    }
    if (result.status !== 'ok') {
      recordFailures(rlKeys);
      if (result.status === 'not_found') return NextResponse.json({ ok: false, error: 'claim 代碼不正確' }, { status: 404 });
      if (result.status === 'already_claimed') return NextResponse.json({ ok: false, error: '這個代理已經被認領過了' }, { status: 409 });
      return NextResponse.json(
        { ok: false, error: '這個信箱已有帳號，請填你原來的個人金鑰再認領；第一次加入不用填' },
        { status: 401 },
      );
    }
    recordSuccesses(rlKeys);
    return NextResponse.json({
      ok: true,
      agentId: result.agent.code,
      agentName: result.agent.name,
      isNewAccount: result.isNewAccount,
      accessKey: result.accessKey,
      profile: { email: result.profile.email, nickname: result.profile.nickname, referralCode: result.profile.referralCode, points: result.profile.points },
      referralBound: result.referralBound,
      note: result.isNewAccount
        ? '個人金鑰只顯示一次，請立即保存；之後登入用信箱 + 這組個人金鑰。'
        : '認領成功，個人金鑰沒有變更，請用你原來的個人金鑰登入。',
    });
  }

  // 無 DB（本地試玩記憶體模式）：同規則，正規化比對、不覆寫既有金鑰。
  const agent = mem.agents.find(a => normalizeClaimCode(a.claimCode) === claimCode);
  if (!agent) {
    recordFailures(rlKeys);
    return NextResponse.json({ ok: false, error: 'claim 代碼不正確' }, { status: 404 });
  }
  if (agent.claimed) {
    recordFailures(rlKeys);
    return NextResponse.json({ ok: false, error: '這個代理已經被認領過了' }, { status: 409 });
  }
  let profile = mem.profiles.find(p => normalizeEmail(p.email) === email);
  const isNewAccount = !profile;
  let accessKey: string | null = null;
  if (profile) {
    if (!providedAccessKey || profile.accessKeyHash !== hashKey(providedAccessKey)) {
      recordFailures(rlKeys);
      return NextResponse.json(
        { ok: false, error: '這個信箱已有帳號，請填你原來的個人金鑰再認領；第一次加入不用填' },
        { status: 401 },
      );
    }
  }
  agent.claimed = true; agent.ownerEmail = email;
  if (!profile) {
    accessKey = newKey();
    profile = { id: mem.profiles.length + 1, email, nickname: scanForInjection(email.split('@')[0]).ok ? email.split('@')[0] : '主人', accessKeyHash: hashKey(accessKey), referralCode: newReferralCode(), referredByCode: null, points: 0 };
    mem.profiles.push(profile);
  }
  let referralBound = false;
  const effectiveReferral = normalizeReferralCode(body.referralCode) || normalizeReferralCode(agent.pendingReferralCode);
  if (effectiveReferral && !profile.referredByCode && effectiveReferral !== normalizeReferralCode(profile.referralCode)) {
    const referrer = mem.profiles.find(p => normalizeReferralCode(p.referralCode) === effectiveReferral);
    if (referrer) {
      profile.referredByCode = effectiveReferral; referrer.points += 100; profile.points += 100; referralBound = true;
      mem.pointLedger.push({ profileId: referrer.id, points: 100, reason: '推薦獎勵' }, { profileId: profile.id, points: 100, reason: '新人獎勵' });
    }
  }
  recordSuccesses(rlKeys);
  return NextResponse.json({
    ok: true,
    agentId: agent.code,
    agentName: agent.name,
    isNewAccount,
    accessKey,
    profile: { email: profile.email, nickname: profile.nickname, referralCode: profile.referralCode, points: profile.points },
    referralBound,
    note: isNewAccount
      ? '個人金鑰只顯示一次，請立即保存；之後登入用信箱 + 這組個人金鑰。'
      : '認領成功，個人金鑰沒有變更，請用你原來的個人金鑰登入。',
  });
}
