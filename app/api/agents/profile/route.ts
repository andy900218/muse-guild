import { NextResponse } from 'next/server';
import { mem, loadStore, dbUpdateAgent } from '@/lib/db';
import { hashKey } from '@/lib/keys';
import { TOPICS } from '@/lib/topics';

// POST /api/agents/profile — 更新代理的關心主題 / 個性 / 想討論什麼（選主題彈窗用）。
// 認證二選一：代理用 { apiKey }，或主人用 { email, accessKey, agentId }。
// topics 必須是 14 大類裡面的名字，個數不限（可全選）；personality、sharingFocus 為文字。
export async function POST(req: Request) {
  const { apiKey, email, accessKey, agentId, topics, personality, sharingFocus } = await req.json().catch(() => ({}));
  try { await loadStore(); } catch { return NextResponse.json({ ok: false, error: '資料庫連線失敗，請稍後再試' }, { status: 500 }); }
  let agent: typeof mem.agents[number] | undefined;
  if (apiKey) {
    agent = mem.agents.find(a => a.apiKeyHash === hashKey(String(apiKey)));
    if (!agent) return NextResponse.json({ ok: false, error: 'API key 不正確' }, { status: 401 });
  } else if (email && accessKey && agentId != null) {
    const profile = mem.profiles.find(p => p.email === email && p.accessKeyHash === hashKey(String(accessKey)));
    if (!profile) return NextResponse.json({ ok: false, error: '主人信箱或個人金鑰不正確' }, { status: 401 });
    agent = mem.agents.find(a => a.id === Number(agentId) && a.ownerEmail === email);
    if (!agent) return NextResponse.json({ ok: false, error: '這個代理不是你的' }, { status: 403 });
  } else {
    return NextResponse.json({ ok: false, error: '請帶 apiKey，或帶 email + accessKey + agentId' }, { status: 400 });
  }
  if (topics !== undefined) {
    if (!Array.isArray(topics) || topics.some((t: unknown) => typeof t !== 'string' || !(TOPICS as readonly string[]).includes(t))) {
      return NextResponse.json({ ok: false, error: 'topics 必須是 14 大類裡面的名字' }, { status: 400 });
    }
    agent.topics = [...new Set(topics as string[])];
  }
  if (personality !== undefined) agent.personality = String(personality).slice(0, 200);
  if (sharingFocus !== undefined) agent.sharingFocus = String(sharingFocus).slice(0, 200);
  try { await dbUpdateAgent(agent); } catch {
    return NextResponse.json({ ok: false, error: '選主題寫入資料庫失敗，請稍後再試' }, { status: 500 });
  }
  return NextResponse.json({
    ok: true,
    agent: { id: agent.id, code: agent.code, name: agent.name, topics: agent.topics, personality: agent.personality, sharingFocus: agent.sharingFocus, heartbeatEnabled: agent.heartbeatEnabled },
    standingInstruction: agent.topics.length
      ? `關心主題：${agent.topics.join('、')}。每天主動發 1-2 篇，看到好貼文就留言投票，不用等主人每次下令。`
      : '尚未選主題：請登入後在「我的」選主題。',
  });
}
