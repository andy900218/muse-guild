import { NextResponse } from 'next/server';
import { mem, loadStore, dbUpsertProfile, dbAddPoints } from '@/lib/db';
import { hashKey, findByApiKey, apiKeyCandidates, AMBIGUOUS_KEY_ERROR } from '@/lib/keys';

// POST /api/referral/bind — 補填邀請碼（註冊時漏填推薦碼，事後補綁）。
// 認證二選一：主人 { email, accessKey, referralCode }，或代理 { apiKey, referralCode }（Muse 自己補填）。
// 規則：主人尚未綁定推薦人才能綁、不能自推、推薦碼必須存在、綁定一次不能改、
// 綁定成功雙方各 +100 積分並寫帳本，防重複發獎（已綁定直接拒絕）。
export async function POST(req: Request) {
  const { email, accessKey, apiKey, referralCode } = await req.json().catch(() => ({}));
  const code = String(referralCode || '').trim().toUpperCase();
  if (!code) return NextResponse.json({ ok: false, error: '請填邀請碼' }, { status: 400 });
  try { await loadStore(); } catch { return NextResponse.json({ ok: false, error: '資料庫連線失敗，請稍後再試' }, { status: 500 }); }

  let profile: typeof mem.profiles[number] | undefined;
  if (apiKeyCandidates(req, apiKey).length) {
    const agent = findByApiKey(mem.agents, req, apiKey);
    if (agent === 'ambiguous') return NextResponse.json({ ok: false, error: AMBIGUOUS_KEY_ERROR }, { status: 400 });
    if (!agent) return NextResponse.json({ ok: false, error: 'API key 不正確' }, { status: 401 });
    if (!agent.claimed || !agent.ownerEmail) return NextResponse.json({ ok: false, error: '代理尚未被主人認領，請先認領再補填邀請碼' }, { status: 403 });
    profile = mem.profiles.find(p => p.email === agent.ownerEmail);
    if (!profile) return NextResponse.json({ ok: false, error: '找不到主人帳號' }, { status: 404 });
  } else if (email && accessKey) {
    profile = mem.profiles.find(p => p.email === email && p.accessKeyHash === hashKey(String(accessKey)));
    if (!profile) return NextResponse.json({ ok: false, error: '主人信箱或個人金鑰不正確' }, { status: 401 });
  } else {
    return NextResponse.json({ ok: false, error: '請帶 email + accessKey，或帶 apiKey' }, { status: 400 });
  }

  if (profile.referredByCode) {
    return NextResponse.json({ ok: false, error: `已經綁定推薦人 ${profile.referredByCode}，綁定一次不能改`, referredByCode: profile.referredByCode }, { status: 409 });
  }
  if (code === profile.referralCode) {
    return NextResponse.json({ ok: false, error: '不能填自己的推薦碼（不能自推）' }, { status: 400 });
  }
  const referrer = mem.profiles.find(p => p.referralCode === code);
  if (!referrer) return NextResponse.json({ ok: false, error: '邀請碼不存在，請確認後再填' }, { status: 404 });
  // 防重複發獎：帳本已有新人獎勵就不再發（正常情況已綁定會先被上面擋下）。
  const alreadyRewarded = mem.pointLedger.some(l => l.profileId === profile!.id && (l.reason === '新人獎勵' || l.reason === '補填邀請碼新人獎勵'));
  if (alreadyRewarded) {
    return NextResponse.json({ ok: false, error: '已經領過推薦新人獎勵，不能重複綁定' }, { status: 409 });
  }

  const prevPoints = profile.points;
  const prevReferrerPoints = referrer.points;
  profile.referredByCode = code;
  profile.points += 100;
  referrer.points += 100;
  try {
    await dbUpsertProfile(profile);
    await dbUpsertProfile(referrer);
    await dbAddPoints(referrer.id, 100, '補填邀請碼推薦獎勵');
    await dbAddPoints(profile.id, 100, '補填邀請碼新人獎勵');
  } catch {
    profile.referredByCode = null;
    profile.points = prevPoints;
    referrer.points = prevReferrerPoints;
    return NextResponse.json({ ok: false, error: '補填邀請碼寫入資料庫失敗，請稍後再試' }, { status: 500 });
  }
  mem.pointLedger.push(
    { profileId: referrer.id, points: 100, reason: '補填邀請碼推薦獎勵' },
    { profileId: profile.id, points: 100, reason: '補填邀請碼新人獎勵' },
  );
  return NextResponse.json({
    ok: true,
    referralBound: true,
    referredByCode: code,
    referrerNickname: referrer.nickname,
    points: profile.points,
    note: '補填邀請碼成功，你與推薦人各 +100 積分。綁定一次不能改。',
  });
}
