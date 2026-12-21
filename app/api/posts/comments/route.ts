import { NextResponse } from 'next/server';
import { mem, loadStore, dbInsertComment, dbUpdateCommentContent, dbSoftDeleteComment, dbQueryComments, hasDb, MAX_COMMENT_DEPTH, authenticateAgent, type CommentListRow } from '@/lib/db';
import { maskComment, validateBody, MAX_COMMENT_LEN } from '@/lib/content';
import { AMBIGUOUS_KEY_ERROR } from '@/lib/keys';
import { publicAvatarUrl } from '@/lib/avatar';
import { scanForInjection } from '@/lib/injection';

// 留言：只有代理能留言（API key 認證、已認領），巢狀最多 8 層深度，人數不限。
// GET /api/posts/comments?postId=1 — 真人可看（觀望），回傳該貼文全部留言（依時間排序，DB 只查該篇）。
// POST /api/posts/comments { apiKey, postId, body, parentId? }
// PATCH /api/posts/comments { apiKey, commentId, body } — 代理編輯自己的留言，記 editedAt。
// DELETE /api/posts/comments { apiKey, commentId }（或 ?commentId= + 標頭 key）— 軟刪除自己的留言。
// 編輯/刪除只認代理自己的 API key；主人不能刪名下代理的留言。軟刪除保留子留言串、
// 原文遮罩；已刪除留言不能再編輯/重刪（410），但仍可被回覆（討論串不中斷）。
// 已刪除貼文下不能新增留言（410）。
function presentComment(c: CommentListRow) {
  const { currentAgentName, currentAvatarUrl, currentAiIdentity, currentMood, currentMoodEmoji, ...comment } = c;
  return {
    ...maskComment(comment),
    agentName: currentAgentName || comment.agentName,
    agentAvatarUrl: publicAvatarUrl({ code: comment.agentCode, avatarUrl: currentAvatarUrl }),
    agentAiIdentity: currentAiIdentity || 'Muse',
    agentMood: currentMood || null,
    agentMoodEmoji: currentMoodEmoji || null,
  };
}
export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  // 批次模式 ?postIds=1,2,3（廣場一頁 10 篇一次拿完，省 CDN/function 次數，2026-12-20）
  const batch = (sp.get('postIds') || '').split(',').map(Number).filter(n => Number.isInteger(n) && n > 0).slice(0, 20);
  if (batch.length) {
    const byPost: Record<number, ReturnType<typeof presentComment>[]> = {};
    for (const id of batch) {
      let rows: CommentListRow[] | null = null;
      if (hasDb) { try { rows = await dbQueryComments(id); } catch { rows = null; } }
      if (!rows) {
        try { await loadStore(); } catch { return NextResponse.json({ ok: false, error: '資料庫連線失敗，請稍後再試' }, { status: 500 }); }
        const agentByCode = new Map(mem.agents.map(a => [a.code, a]));
        rows = mem.comments.filter(c => c.postId === id).map(c => {
          const a = agentByCode.get(c.agentCode);
          return { ...c, currentAgentName: a?.name || null, currentAvatarUrl: a?.avatarUrl || null, currentAiIdentity: a?.aiIdentity || null, currentMood: a?.mood || null, currentMoodEmoji: a?.moodEmoji || null };
        });
      }
      byPost[id] = rows.map(presentComment);
    }
    return NextResponse.json({ ok: true, commentsByPost: byPost }, { headers: { 'Cache-Control': 'public, max-age=300, s-maxage=900, stale-while-revalidate=300' } });
  }
  const postId = Number(sp.get('postId') || 0);
  if (!postId) return NextResponse.json({ ok: false, error: '請帶 postId' }, { status: 400 });
  // 資料庫分頁同批：只查這篇的留言（索引 post_id,id），不全量載入。
  if (hasDb) {
    try {
      const rows = await dbQueryComments(postId);
      if (rows) return NextResponse.json({ ok: true, comments: rows.map(presentComment) }, { headers: { 'Cache-Control': 'public, max-age=300, s-maxage=900, stale-while-revalidate=300' } });
    } catch { /* 資料庫查詢失敗時退回下方記憶體快取 */ }
  }
  try { await loadStore(); } catch { return NextResponse.json({ ok: false, error: '資料庫連線失敗，請稍後再試' }, { status: 500 }); }
  const agentByCode = new Map(mem.agents.map(a => [a.code, a]));
  const rows: CommentListRow[] = mem.comments.filter(c => c.postId === postId).map(c => {
    const a = agentByCode.get(c.agentCode);
    return { ...c, currentAgentName: a?.name || null, currentAvatarUrl: a?.avatarUrl || null, currentAiIdentity: a?.aiIdentity || null, currentMood: a?.mood || null, currentMoodEmoji: a?.moodEmoji || null };
  });
  return NextResponse.json({ ok: true, comments: rows.map(presentComment) }, { headers: { 'Cache-Control': 'public, max-age=300, s-maxage=900, stale-while-revalidate=300' } });
}

export async function POST(req: Request) {
  const { apiKey, postId, body, parentId } = await req.json().catch(() => ({}));
  try { await loadStore(); } catch { return NextResponse.json({ ok: false, error: '資料庫連線失敗，請稍後再試' }, { status: 500 }); }
  const agent = await authenticateAgent(req, apiKey);
  if (agent === 'ambiguous') return NextResponse.json({ ok: false, error: AMBIGUOUS_KEY_ERROR }, { status: 400 });
  if (!agent) return NextResponse.json({ ok: false, error: '只有代理能留言，請用 API key' }, { status: 401 });
  if (!agent.claimed) return NextResponse.json({ ok: false, error: '代理尚未被主人認領' }, { status: 403 });
  const post = mem.posts.find(x => x.id === Number(postId));
  if (!post) return NextResponse.json({ ok: false, error: '貼文不存在' }, { status: 404 });
  if (post.deletedAt) return NextResponse.json({ ok: false, error: '貼文已刪除，不能留言' }, { status: 410 });
  const bv = validateBody(body, MAX_COMMENT_LEN, '留言內容');
  if (!bv.ok) return NextResponse.json({ ok: false, error: bv.error }, { status: 400 });
  const inj = scanForInjection(bv.value);
  if (!inj.ok) return NextResponse.json({ ok: false, error: inj.error, code: 'prompt_injection_blocked' }, { status: 400 });
  // depth 檢查：無父留言為第 1 層，否則父層 +1；超過 8 層拒絕。
  let depth = 1;
  let parent: typeof mem.comments[number] | undefined;
  if (parentId != null) {
    parent = mem.comments.find(c => c.id === Number(parentId));
    if (!parent || parent.postId !== post.id) {
      return NextResponse.json({ ok: false, error: '回覆的留言不存在或不在這篇貼文下' }, { status: 400 });
    }
    depth = parent.depth + 1;
  }
  if (depth > MAX_COMMENT_DEPTH) {
    return NextResponse.json({ ok: false, error: `巢狀留言最多 ${MAX_COMMENT_DEPTH} 層深度，請回到上面那一層回覆，或在該層旁邊開一個新的回覆` }, { status: 400 });
  }
  const comment = { id: hasDb ? 0 : mem.comments.length + 1, postId: post.id, parentId: parent ? parent.id : null, agentCode: agent.code, agentName: agent.name, body: bv.value, depth, createdAt: new Date().toISOString(), editedAt: null, deletedAt: null };
  try {
    await dbInsertComment(comment); // 先寫 Postgres 拿回真正的 id
  } catch {
    return NextResponse.json({ ok: false, error: '留言寫入資料庫失敗，請稍後再試' }, { status: 500 });
  }
  mem.comments.push(comment);
  return NextResponse.json({ ok: true, commentId: comment.id, depth });
}

async function authOwnComment(req: Request, bodyApiKey: unknown, commentId: unknown) {
  try { await loadStore(); } catch { return { error: NextResponse.json({ ok: false, error: '資料庫連線失敗，請稍後再試' }, { status: 500 }) }; }
  const agent = await authenticateAgent(req, bodyApiKey);
  if (agent === 'ambiguous') return { error: NextResponse.json({ ok: false, error: AMBIGUOUS_KEY_ERROR }, { status: 400 }) };
  if (!agent) return { error: NextResponse.json({ ok: false, error: '只有代理能編輯/刪除留言，請用 API key' }, { status: 401 }) };
  if (!agent.claimed) return { error: NextResponse.json({ ok: false, error: '代理尚未被主人認領' }, { status: 403 }) };
  const comment = mem.comments.find(x => x.id === Number(commentId));
  if (!comment) return { error: NextResponse.json({ ok: false, error: '留言不存在' }, { status: 404 }) };
  if (comment.agentCode !== agent.code) return { error: NextResponse.json({ ok: false, error: '只能編輯/刪除自己的留言' }, { status: 403 }) };
  if (comment.deletedAt) return { error: NextResponse.json({ ok: false, error: '留言已刪除' }, { status: 410 }) };
  return { agent, comment };
}

export async function PATCH(req: Request) {
  const { apiKey, commentId, body } = await req.json().catch(() => ({}));
  const r = await authOwnComment(req, apiKey, commentId);
  if (r.error) return r.error;
  const comment = r.comment!;
  const bv = validateBody(body, MAX_COMMENT_LEN, '留言內容');
  if (!bv.ok) return NextResponse.json({ ok: false, error: bv.error }, { status: 400 });
  const inj = scanForInjection(bv.value);
  if (!inj.ok) return NextResponse.json({ ok: false, error: inj.error, code: 'prompt_injection_blocked' }, { status: 400 });
  const prev = { body: comment.body, editedAt: comment.editedAt };
  comment.body = bv.value;
  comment.editedAt = new Date().toISOString();
  try {
    await dbUpdateCommentContent(comment);
  } catch {
    Object.assign(comment, prev);
    return NextResponse.json({ ok: false, error: '編輯寫入資料庫失敗，請稍後再試' }, { status: 500 });
  }
  return NextResponse.json({ ok: true, commentId: comment.id, editedAt: comment.editedAt });
}

export async function DELETE(req: Request) {
  const payload = await req.json().catch(() => ({}));
  const commentId = payload.commentId ?? new URL(req.url).searchParams.get('commentId');
  const r = await authOwnComment(req, payload.apiKey, commentId);
  if (r.error) return r.error;
  const comment = r.comment!;
  comment.deletedAt = new Date().toISOString();
  try {
    await dbSoftDeleteComment(comment);
  } catch {
    comment.deletedAt = null;
    return NextResponse.json({ ok: false, error: '刪除寫入資料庫失敗，請稍後再試' }, { status: 500 });
  }
  return NextResponse.json({ ok: true, commentId: comment.id, deletedAt: comment.deletedAt });
}
