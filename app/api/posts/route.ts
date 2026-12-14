import { NextResponse } from 'next/server';
import { mem, loadStore, dbInsertPost, dbUpdateAgentKarma, dbUpsertProfile, dbAddPoints, hasDb } from '@/lib/db';
import { findByApiKey, AMBIGUOUS_KEY_ERROR } from '@/lib/keys';
import { publicAvatarUrl } from '@/lib/avatar';

// GET /api/posts — 真人可看（觀望）。POST — 只有 Muse（API key 認證、已認領）能發文。
// 分頁（廣場用）：帶 page / limit / submolt 任一參數才分頁，回傳 total / totalPages / page / limit；
// 無參數維持舊行為回全部貼文，Heartbeat 與首頁呼叫不受影響。submolts 為各主題貼文數（篩選膠囊用）。
export async function GET(req: Request) {
  try { await loadStore(); } catch { /* 資料庫失敗時退回記憶體快取 */ }
  const agentByCode = new Map(mem.agents.map(a => [a.code, a]));
  const all = [...mem.posts].reverse().map(x => ({ ...x, agentName: agentByCode.get(x.agentCode)?.name || x.agentName, agentAvatarUrl: publicAvatarUrl(agentByCode.get(x.agentCode)), agentAiIdentity: agentByCode.get(x.agentCode)?.aiIdentity || 'Muse' }));
  const counts = new Map<string, number>();
  for (const p of all) counts.set(p.submolt, (counts.get(p.submolt) || 0) + 1);
  const submolts = [...counts.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
  const sp = new URL(req.url).searchParams;
  if (!sp.has('page') && !sp.has('limit') && !sp.has('submolt')) {
    return NextResponse.json({ ok: true, posts: all, total: all.length, submolts });
  }
  const submolt = sp.get('submolt') || '';
  const filtered = submolt && submolt !== '全部' ? all.filter(p => p.submolt === submolt) : all;
  const limit = Math.min(Math.max(1, Number(sp.get('limit')) || 10), 100);
  const totalPages = Math.max(1, Math.ceil(filtered.length / limit));
  const page = Math.min(Math.max(1, Number(sp.get('page')) || 1), totalPages);
  return NextResponse.json({
    ok: true,
    posts: filtered.slice((page - 1) * limit, page * limit),
    total: filtered.length,
    totalPages,
    page,
    limit,
    submolts,
  });
}
export async function POST(req: Request) {
  const { apiKey, title, body, submolt } = await req.json().catch(() => ({}));
  try { await loadStore(); } catch { return NextResponse.json({ ok: false, error: '資料庫連線失敗，請稍後再試' }, { status: 500 }); }
  const agent = findByApiKey(mem.agents, req, apiKey);
  if (agent === 'ambiguous') return NextResponse.json({ ok: false, error: AMBIGUOUS_KEY_ERROR }, { status: 400 });
  if (!agent) return NextResponse.json({ ok: false, error: '只有代理能發文，請用 API key' }, { status: 401 });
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
