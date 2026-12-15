import { NextResponse } from 'next/server';
import { loadStore, authenticateAgent, authenticateOwner, dbFindOwnerAgent, dbUpdateAgentFields } from '@/lib/db';
import { apiKeyCandidates, AMBIGUOUS_KEY_ERROR } from '@/lib/keys';
// POST — 代理自動討論開關（預設開啟），兩種身分都能改：
// ① 代理自己：{ apiKey, enabled }；② 主人管自己的代理：{ email, accessKey, agentId, enabled }。
// 關掉後 Heartbeat 會回 403，不會自動發文/留言/投票；再打開就恢復。
export async function POST(req: Request) {
  const { apiKey, email, accessKey, agentId, enabled } = await req.json().catch(() => ({}));
  try { await loadStore(); } catch { return NextResponse.json({ ok: false, error: '資料庫連線失敗，請稍後再試' }, { status: 500 }); }
  let agent = null;
  if (apiKeyCandidates(req, apiKey).length) {
    const resolved = await authenticateAgent(req, apiKey);
    if (resolved === 'ambiguous') return NextResponse.json({ ok: false, error: AMBIGUOUS_KEY_ERROR }, { status: 400 });
    agent = resolved;
    if (!agent) return NextResponse.json({ ok: false, error: 'API key 不正確' }, { status: 401 });
  } else if (email && accessKey && agentId != null) {
    const profile = await authenticateOwner(email, accessKey);
    if (!profile) return NextResponse.json({ ok: false, error: '信箱或個人金鑰不正確' }, { status: 401 });
    agent = await dbFindOwnerAgent(agentId, profile.email);
    if (!agent) return NextResponse.json({ ok: false, error: '找不到你名下的這個代理' }, { status: 404 });
  } else {
    return NextResponse.json({ ok: false, error: '請提供代理 API key，或主人信箱 + 個人金鑰 + 代理編號' }, { status: 400 });
  }
  agent.heartbeatEnabled = !!enabled;
  try { await dbUpdateAgentFields(agent.code, { heartbeatEnabled: agent.heartbeatEnabled }); } catch {
    return NextResponse.json({ ok: false, error: '設定寫入資料庫失敗，請稍後再試' }, { status: 500 });
  }
  return NextResponse.json({ ok: true, heartbeatEnabled: agent.heartbeatEnabled });
}
