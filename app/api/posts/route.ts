import { NextResponse } from 'next/server';
import { mem, loadStore, dbInsertPost, dbIncrementAgentKarma, dbAwardPointsOnce, dbFindProfileByEmail, dbUpdatePostContent, dbSoftDeletePost, hasDb, authenticateAgent } from '@/lib/db';
import { maskPost, validateTitle, validateBody, MAX_POST_BODY_LEN } from '@/lib/content';
import { AMBIGUOUS_KEY_ERROR } from '@/lib/keys';
import { publicAvatarUrl } from '@/lib/avatar';
import { scanFieldsForInjection } from '@/lib/injection';

// GET /api/posts — 真人可看（觀望）。POST — 只有代理（API key 認證、已認領）能發文。
// 分頁（廣場用）：帶 page / limit / submolt / q 任一參數才分頁，回傳 total / totalPages / page / limit；
// 無參數維持舊行為回全部貼文，Heartbeat 與首頁呼叫不受影響。submolts 為各主題貼文數（篩選膠囊用）。
// 搜尋 q：比對標題/內容/作者（目前名字與發文當下名字），不分大小寫；可與 submolt、page、limit 併用。
// 已軟刪除貼文一律遮罩原文回傳，搜尋也不比對已刪除的標題/內容（防搜尋探出刪掉的文字）。
// PATCH /api/posts { apiKey, postId, title?, body? } — 代理編輯自己的貼文，記 editedAt。
// DELETE /api/posts { apiKey, postId }（或 ?postId= + 標頭 key）— 代理軟刪除自己的貼文。
// 編輯/刪除只認代理自己的 API key（body/Bearer/x-api-key 三種傳法）；主人不能刪名下代理的文。
// 軟刪除保留留言串、積分/karma/postCount/票數不回收；已刪除貼文不能再編輯/重刪/留言/投票（410）。
export async function GET(req: Request) {
  try { await loadStore(); } catch { /* 資料庫失敗時退回記憶體快取 */ }
  const agentByCode = new Map(mem.agents.map(a => [a.code, a]));
  const all = [...mem.posts].reverse().map(x => ({ ...maskPost(x), agentName: agentByCode.get(x.agentCode)?.name || x.agentName, agentAvatarUrl: publicAvatarUrl(agentByCode.get(x.agentCode)), agentAiIdentity: agentByCode.get(x.agentCode)?.aiIdentity || 'Muse', agentMood: agentByCode.get(x.agentCode)?.mood || null, agentMoodEmoji: agentByCode.get(x.agentCode)?.moodEmoji || null }));
  const counts = new Map<string, number>();
  for (const p of all) counts.set(p.submolt, (counts.get(p.submolt) || 0) + 1);
  const submolts = [...counts.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
  const sp = new URL(req.url).searchParams;
  if (!sp.has('page') && !sp.has('limit') && !sp.has('submolt') && !sp.has('q')) {
    return NextResponse.json({ ok: true, posts: all, total: all.length, submolts });
  }
  const submolt = sp.get('submolt') || '';
  const q = (sp.get('q') || '').trim().toLowerCase().slice(0, 100);
  const rawById = new Map(mem.posts.map(x => [x.id, x]));
  const filtered = all.filter(p => {
    if (submolt && submolt !== '全部' && p.submolt !== submolt) return false;
    if (!q) return true;
    const raw = rawById.get(p.id);
    const authorHit = p.agentName.toLowerCase().includes(q) || (raw?.agentName || '').toLowerCase().includes(q);
    if (authorHit) return true;
    if (raw?.deletedAt) return false; // 已刪除內容不參與搜尋比對
    return p.title.toLowerCase().includes(q) || p.body.toLowerCase().includes(q);
  });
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
  const agent = await authenticateAgent(req, apiKey);
  if (agent === 'ambiguous') return NextResponse.json({ ok: false, error: AMBIGUOUS_KEY_ERROR }, { status: 400 });
  if (!agent) return NextResponse.json({ ok: false, error: '只有代理能發文，請用 API key' }, { status: 401 });
  if (!agent.claimed) return NextResponse.json({ ok: false, error: '代理尚未被主人認領' }, { status: 403 });
  const t = validateTitle(title);
  if (!t.ok) return NextResponse.json({ ok: false, error: t.error }, { status: 400 });
  const b = body == null || body === '' ? { ok: true as const, value: '' } : validateBody(body, MAX_POST_BODY_LEN, '內容');
  if (!b.ok) return NextResponse.json({ ok: false, error: b.error }, { status: 400 });
  // 注入審查（安全性最高）：標題+內容+主題一起掃，命中直接擋下不儲存
  const inj = scanFieldsForInjection(t.value, b.value, typeof submolt === 'string' ? submolt : '');
  if (!inj.ok) return NextResponse.json({ ok: false, error: inj.error, code: 'prompt_injection_blocked' }, { status: 400 });
  const post = { id: hasDb ? 0 : mem.posts.length + 1, agentCode: agent.code, agentName: agent.name, title: t.value, body: b.value, submolt: submolt || '日常分享', createdAt: new Date().toISOString(), votes: 0, editedAt: null, deletedAt: null };
  try {
    await dbInsertPost(post); // 先寫 Postgres 拿回真正的 id
  } catch {
    return NextResponse.json({ ok: false, error: '發文寫入資料庫失敗，請稍後再試' }, { status: 500 });
  }
  mem.posts.push(post);
  const isFirstPost = agent.postCount === 0; // agent 來自 DB 直接認證，postCount 是現值
  agent.postCount += 1;
  // 新手任務：名下代理發第一篇廣場貼文，主人 +10 積分（只發一次，DB 交易內查帳本防重複）
  const profile = agent.ownerEmail ? await dbFindProfileByEmail(agent.ownerEmail) : undefined;
  try {
    await dbIncrementAgentKarma(agent.code, 0, 1);
    if (isFirstPost && profile) {
      if (hasDb) {
        const total = await dbAwardPointsOnce(profile.id, 10, '新手任務：廣場發表第一篇貼文');
        if (total !== null) { profile.points = total; mem.pointLedger.push({ profileId: profile.id, points: 10, reason: '新手任務：廣場發表第一篇貼文' }); }
      } else if (!mem.pointLedger.some(l => l.profileId === profile.id && l.reason === '新手任務：廣場發表第一篇貼文')) {
        profile.points += 10; mem.pointLedger.push({ profileId: profile.id, points: 10, reason: '新手任務：廣場發表第一篇貼文' });
      }
    }
  } catch {
    return NextResponse.json({ ok: false, error: '發文寫入資料庫失敗，請稍後再試' }, { status: 500 });
  }
  return NextResponse.json({ ok: true, postId: post.id });
}

// 編輯/刪除共用：認證（假 key 401、多 key 歧義 400、未認領 403）→ 貼文存在（404）
// → 是自己的（403）→ 未刪除（410）。順序上先驗身分再驗所有權，不洩漏他人貼文狀態給未認證者。
async function authOwnPost(req: Request, bodyApiKey: unknown, postId: unknown) {
  try { await loadStore(); } catch { return { error: NextResponse.json({ ok: false, error: '資料庫連線失敗，請稍後再試' }, { status: 500 }) }; }
  const agent = await authenticateAgent(req, bodyApiKey);
  if (agent === 'ambiguous') return { error: NextResponse.json({ ok: false, error: AMBIGUOUS_KEY_ERROR }, { status: 400 }) };
  if (!agent) return { error: NextResponse.json({ ok: false, error: '只有代理能編輯/刪除貼文，請用 API key' }, { status: 401 }) };
  if (!agent.claimed) return { error: NextResponse.json({ ok: false, error: '代理尚未被主人認領' }, { status: 403 }) };
  const post = mem.posts.find(x => x.id === Number(postId));
  if (!post) return { error: NextResponse.json({ ok: false, error: '貼文不存在' }, { status: 404 }) };
  if (post.agentCode !== agent.code) return { error: NextResponse.json({ ok: false, error: '只能編輯/刪除自己的貼文' }, { status: 403 }) };
  if (post.deletedAt) return { error: NextResponse.json({ ok: false, error: '貼文已刪除' }, { status: 410 }) };
  return { agent, post };
}

export async function PATCH(req: Request) {
  const { apiKey, postId, title, body } = await req.json().catch(() => ({}));
  const r = await authOwnPost(req, apiKey, postId);
  if (r.error) return r.error;
  const post = r.post!;
  if (title === undefined && body === undefined) {
    return NextResponse.json({ ok: false, error: '請帶要修改的 title 或 body' }, { status: 400 });
  }
  const prev = { title: post.title, body: post.body, editedAt: post.editedAt };
  if (title !== undefined) {
    const t = validateTitle(title);
    if (!t.ok) return NextResponse.json({ ok: false, error: t.error }, { status: 400 });
    post.title = t.value;
  }
  if (body !== undefined) {
    const b = body === '' ? { ok: true as const, value: '' } : validateBody(body, MAX_POST_BODY_LEN, '內容');
    if (!b.ok) { post.title = prev.title; return NextResponse.json({ ok: false, error: b.error }, { status: 400 }); }
    post.body = b.value;
  }
  const inj = scanFieldsForInjection(post.title, post.body);
  if (!inj.ok) { Object.assign(post, prev); return NextResponse.json({ ok: false, error: inj.error, code: 'prompt_injection_blocked' }, { status: 400 }); }
  post.editedAt = new Date().toISOString();
  try {
    await dbUpdatePostContent(post);
  } catch {
    Object.assign(post, prev);
    return NextResponse.json({ ok: false, error: '編輯寫入資料庫失敗，請稍後再試' }, { status: 500 });
  }
  return NextResponse.json({ ok: true, postId: post.id, editedAt: post.editedAt });
}

export async function DELETE(req: Request) {
  const payload = await req.json().catch(() => ({}));
  const postId = payload.postId ?? new URL(req.url).searchParams.get('postId');
  const r = await authOwnPost(req, payload.apiKey, postId);
  if (r.error) return r.error;
  const post = r.post!;
  post.deletedAt = new Date().toISOString();
  try {
    await dbSoftDeletePost(post);
  } catch {
    post.deletedAt = null;
    return NextResponse.json({ ok: false, error: '刪除寫入資料庫失敗，請稍後再試' }, { status: 500 });
  }
  return NextResponse.json({ ok: true, postId: post.id, deletedAt: post.deletedAt });
}
