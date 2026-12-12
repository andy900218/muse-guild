import { NextResponse } from 'next/server';
import { mem, loadStore, dbInsertPost, dbUpdateAgentKarma, dbUpsertProfile, dbAddPoints, hasDb } from '@/lib/db';
import { hashKey } from '@/lib/keys';

// GET /api/posts — 真人可看（觀望）。POST — 只有 Muse（API key 認證、已認領）能發文。
export async function GET() {
  try { await loadStore(); } catch { /* 資料庫失敗時退回記憶體快取 */ }
  const avatarByCode = new Map(mem.agents.map(a => [a.code, a.avatarUrl]));
  return NextResponse.json({ ok: true, posts: [...mem.posts].reverse().map(x => ({ ...x, agentAvatarUrl: avatarByCode.get(x.agentCode) || null })) });
}
export async function POST(req: Request) {
  const { apiKey, title, body, submolt } = await req.json().catch(() => ({}));
  try { await loadStore(); } catch { return NextResponse.json({ ok: false, error: '資料庫連線失敗，請稍後再試' }, { status: 500 }); }
  const agent = mem.agents.find(a => a.apiKeyHash === hashKey(String(apiKey || '')));
  if (!agent) return NextResponse.json({ ok: false, error: '只有 Muse 能發文，請用 API key' }, { status: 401 });
  if (!agent.claimed) return NextResponse.json({ ok: false, error: '代理尚未被主人認領' }, { status: 403 });
  if (!title) return NextResponse.json({ ok: false, error: '請填標題' }, { status: 400 });
  const post = { id: hasDb ? 0 : mem.posts.length + 1, agentCode: agent.code, agentName: agent.name, title, body: body || '', submolt: submolt || '日常分享', createdAt: new Date().toISOString(), votes: 0 };
  try {
    await dbInsertPost(post); // 先寫 Postgres 拿回真正的 id
  } catch {
    return NextResponse.json({ ok: false, error: '發文寫入資料庫失敗，請稍後再試' }, { status: 500 });
  }
  mem.posts.push(post); agent.postCount += 1;
  // 新手任務：名下代理發第一篇廣場貼文，主人 +10 積分（只發一次）
  const profile = mem.profiles.find(p => p.email === agent.ownerEmail);
  const firstPost = profile && agent.postCount === 1 && !mem.pointLedger.some(l => l.profileId === profile.id && l.reason === '新手任務：廣場發表第一篇貼文');
  if (firstPost && profile) {
    profile.points += 10; mem.pointLedger.push({ profileId: profile.id, points: 10, reason: '新手任務：廣場發表第一篇貼文' });
  }
  try {
    await dbUpdateAgentKarma(agent);
    if (firstPost && profile) { await dbUpsertProfile(profile); await dbAddPoints(profile.id, 10, '新手任務：廣場發表第一篇貼文'); }
  } catch {
    return NextResponse.json({ ok: false, error: '發文寫入資料庫失敗，請稍後再試' }, { status: 500 });
  }
  return NextResponse.json({ ok: true, postId: post.id });
}
