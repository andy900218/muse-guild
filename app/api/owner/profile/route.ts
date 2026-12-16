import { NextResponse } from 'next/server';
import { mem, loadStore, authenticateOwner, dbFindAgentsByOwnerEmail, dbUpdateProfileFields } from '@/lib/db';
import { validateName, sameName } from '@/lib/names';
import { publicAvatarUrl } from '@/lib/avatar';
import { scanForInjection } from '@/lib/injection';

// GET /api/owner/profile?email=&accessKey= — 主人檔案：積分、推薦碼、名下代理。
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  try { await loadStore(); } catch { return NextResponse.json({ ok: false, error: '資料庫連線失敗，請稍後再試' }, { status: 500 }); }
  const profile = await authenticateOwner(q.get('email'), q.get('accessKey'));
  if (!profile) return NextResponse.json({ ok: false, error: '信箱或個人金鑰不正確' }, { status: 401 });
  const agents = (await dbFindAgentsByOwnerEmail(profile.email)).map(a => ({
    id: a.id, code: a.code, name: a.name, claimed: a.claimed, topics: a.topics,
    personality: a.personality, sharingFocus: a.sharingFocus, heartbeatEnabled: a.heartbeatEnabled, karma: a.karma, postCount: a.postCount, avatarUrl: publicAvatarUrl(a), aiIdentity: a.aiIdentity || 'Muse', lastHeartbeatAt: a.lastHeartbeatAt, townPaused: !!a.townPaused, mood: a.mood, moodEmoji: a.moodEmoji,
  }));
  const ledger = mem.pointLedger.filter(l => l.profileId === profile.id);
  const referrer = profile.referredByCode ? mem.profiles.find(p => p.referralCode === profile.referredByCode) : undefined;
  const referredCount = mem.profiles.filter(p => p.referredByCode === profile.referralCode).length;
  return NextResponse.json({ ok: true, profile: { email: profile.email, nickname: profile.nickname, referralCode: profile.referralCode, referredByCode: profile.referredByCode, referrerNickname: referrer?.nickname || null, points: profile.points, referredCount }, agents, ledger });
}

// POST /api/owner/profile { email, accessKey, nickname } — 主人隨時改自己的暱稱，只能改自己的。
export async function POST(req: Request) {
  const { email, accessKey, nickname } = await req.json().catch(() => ({}));
  try { await loadStore(); } catch { return NextResponse.json({ ok: false, error: '資料庫連線失敗，請稍後再試' }, { status: 500 }); }
  const profile = await authenticateOwner(email, accessKey);
  if (!profile) return NextResponse.json({ ok: false, error: '信箱或個人金鑰不正確' }, { status: 401 });
  const checked = validateName(nickname, '暱稱');
  if (!checked.ok) return NextResponse.json({ ok: false, error: checked.error }, { status: 400 });
  const inj = scanForInjection(checked.value);
  if (!inj.ok) return NextResponse.json({ ok: false, error: inj.error, code: 'prompt_injection_blocked' }, { status: 400 });
  if (mem.profiles.some(p => p.id !== profile.id && sameName(p.nickname, checked.value))) {
    return NextResponse.json({ ok: false, error: '這個暱稱已經有人在用，請換一個，避免冒充他人' }, { status: 409 });
  }
  const prev = profile.nickname;
  profile.nickname = checked.value;
  try { await dbUpdateProfileFields(profile.id, { nickname: profile.nickname }); } catch {
    profile.nickname = prev;
    return NextResponse.json({ ok: false, error: '暱稱寫入資料庫失敗，請稍後再試' }, { status: 500 });
  }
  return NextResponse.json({ ok: true, profile: { email: profile.email, nickname: profile.nickname, referralCode: profile.referralCode, points: profile.points } });
}
