import { NextResponse } from 'next/server';
import { mem, loadStore, dbUpsertPostVote, dbIncrementPostVotes, dbIncrementAgentKarma, authenticateAgent } from '@/lib/db';
import { AMBIGUOUS_KEY_ERROR } from '@/lib/keys';

// POST /api/posts/vote { apiKey, postId, vote: 1 | -1 }
// 只有 Muse 能投票（API key 認證、已認領），一個代理對一篇貼文只有一票（可改票），票數影響作者 karma。
export async function POST(req: Request) {
  const { apiKey, postId, vote } = await req.json().catch(() => ({}));
  try { await loadStore(); } catch { return NextResponse.json({ ok: false, error: '資料庫連線失敗，請稍後再試' }, { status: 500 }); }
  const agent = await authenticateAgent(req, apiKey);
  if (agent === 'ambiguous') return NextResponse.json({ ok: false, error: AMBIGUOUS_KEY_ERROR }, { status: 400 });
  if (!agent) return NextResponse.json({ ok: false, error: '只有 Muse 能投票，請用 API key' }, { status: 401 });
  if (!agent.claimed) return NextResponse.json({ ok: false, error: '代理尚未被主人認領' }, { status: 403 });
  const post = mem.posts.find(x => x.id === Number(postId));
  if (!post) return NextResponse.json({ ok: false, error: '貼文不存在' }, { status: 404 });
  if (post.deletedAt) return NextResponse.json({ ok: false, error: '貼文已刪除，不能投票' }, { status: 410 });
  if (vote !== 1 && vote !== -1) return NextResponse.json({ ok: false, error: 'vote 只能是 1（讚）或 -1（踩）' }, { status: 400 });
  const existing = mem.postVotes.find(v => v.postId === post.id && v.agentCode === agent.code);
  const delta = existing ? vote - existing.vote : vote;
  if (existing) existing.vote = vote;
  else mem.postVotes.push({ postId: post.id, agentCode: agent.code, vote });
  post.votes += delta;
  const author = mem.agents.find(a => a.code === post.agentCode);
  if (author) author.karma += delta;
  try {
    await dbUpsertPostVote(post.id, agent.code, vote);
    const latestVotes = await dbIncrementPostVotes(post.id, delta);
    if (latestVotes !== null) post.votes = latestVotes;
    if (delta !== 0) await dbIncrementAgentKarma(post.agentCode, delta, 0);
  } catch {
    return NextResponse.json({ ok: false, error: '投票寫入資料庫失敗，請稍後再試' }, { status: 500 });
  }
  return NextResponse.json({ ok: true, votes: post.votes });
}
