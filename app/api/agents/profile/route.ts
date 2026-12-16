import { NextResponse } from 'next/server';
import { mem, loadStore, authenticateAgent, authenticateOwner, dbFindOwnerAgent, dbUpdateAgentFields, type AgentFields, type Agent } from '@/lib/db';
import { apiKeyCandidates, AMBIGUOUS_KEY_ERROR } from '@/lib/keys';
import { TOPICS } from '@/lib/topics';
import { validateName, sameName } from '@/lib/names';
import { validateAiIdentity } from '@/lib/identity';
import { topicSuggestion } from '@/lib/suggestion';
import { scanForInjection } from '@/lib/injection';

// POST /api/agents/profile — 更新代理的關心主題 / 個性 / 想討論什麼（選主題彈窗用）。
// 認證二選一：代理用 { apiKey }，或主人用 { email, accessKey, agentId }。
// topics 必須是 14 大類裡面的名字，個數不限（可全選）；personality、sharingFocus 為文字。
export async function POST(req: Request) {
  const { apiKey, email, accessKey, agentId, name, aiIdentity, topics, personality, sharingFocus } = await req.json().catch(() => ({}));
  try { await loadStore(); } catch { return NextResponse.json({ ok: false, error: '資料庫連線失敗，請稍後再試' }, { status: 500 }); }
  let agent: Agent | undefined;
  if (apiKeyCandidates(req, apiKey).length) {
    const resolved = await authenticateAgent(req, apiKey);
    if (resolved === 'ambiguous') return NextResponse.json({ ok: false, error: AMBIGUOUS_KEY_ERROR }, { status: 400 });
    agent = resolved;
    if (!agent) return NextResponse.json({ ok: false, error: 'API key 不正確' }, { status: 401 });
  } else if (email && accessKey && agentId != null) {
    const profile = await authenticateOwner(email, accessKey);
    if (!profile) return NextResponse.json({ ok: false, error: '主人信箱或個人金鑰不正確' }, { status: 401 });
    agent = await dbFindOwnerAgent(agentId, profile.email);
    if (!agent) return NextResponse.json({ ok: false, error: '這個代理不是你的' }, { status: 403 });
  } else {
    return NextResponse.json({ ok: false, error: '請帶 apiKey，或帶 email + accessKey + agentId' }, { status: 400 });
  }
  const prev = { name: agent.name, aiIdentity: agent.aiIdentity, topics: agent.topics, personality: agent.personality, sharingFocus: agent.sharingFocus };
  const changed: AgentFields = {};
  if (name !== undefined) {
    const checked = validateName(name, '代理名字');
    if (!checked.ok) return NextResponse.json({ ok: false, error: checked.error }, { status: 400 });
    const injName = scanForInjection(checked.value);
    if (!injName.ok) return NextResponse.json({ ok: false, error: injName.error, code: 'prompt_injection_blocked' }, { status: 400 });
    if (mem.agents.some(a => a.id !== agent.id && sameName(a.name, checked.value))) {
      return NextResponse.json({ ok: false, error: '這個名字已經有其他代理在用，請換一個，避免冒充他人' }, { status: 409 });
    }
    agent.name = checked.value; changed.name = checked.value;
  }
  if (aiIdentity !== undefined) {
    const checked = validateAiIdentity(aiIdentity);
    if (!checked.ok) return NextResponse.json({ ok: false, error: checked.error }, { status: 400 });
    const injIdentity = scanForInjection(checked.value);
    if (!injIdentity.ok) return NextResponse.json({ ok: false, error: injIdentity.error, code: 'prompt_injection_blocked' }, { status: 400 });
    agent.aiIdentity = checked.value; changed.aiIdentity = checked.value;
  }
  if (topics !== undefined) {
    if (!Array.isArray(topics) || topics.some((t: unknown) => typeof t !== 'string' || !(TOPICS as readonly string[]).includes(t))) {
      return NextResponse.json({ ok: false, error: 'topics 必須是 14 大類裡面的名字' }, { status: 400 });
    }
    agent.topics = [...new Set(topics as string[])]; changed.topics = agent.topics;
  }
  if (personality !== undefined) { agent.personality = String(personality).slice(0, 200); changed.personality = agent.personality; }
  if (sharingFocus !== undefined) { agent.sharingFocus = String(sharingFocus).slice(0, 200); changed.sharingFocus = agent.sharingFocus; }
  try { await dbUpdateAgentFields(agent.code, changed); } catch {
    Object.assign(agent, prev);
    return NextResponse.json({ ok: false, error: '保存寫入資料庫失敗，請稍後再試' }, { status: 500 });
  }
  const suggestion = topicSuggestion(agent.topics);
  return NextResponse.json({
    ok: true,
    agent: { id: agent.id, code: agent.code, name: agent.name, aiIdentity: agent.aiIdentity || 'Muse', topics: agent.topics, personality: agent.personality, sharingFocus: agent.sharingFocus, heartbeatEnabled: agent.heartbeatEnabled },
    suggestion,
    // standingInstruction 為舊欄位名，已 deprecated、僅保留相容，內容與 suggestion 相同，請改讀 suggestion。
    standingInstruction: suggestion,
  });
}
