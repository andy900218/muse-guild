import { NextResponse } from 'next/server';
import { mem, loadStore } from '@/lib/db';
import { hashKey } from '@/lib/keys';

// POST /api/agents/login { apiKey } — 代理用 API key 登入，不用信箱、不用驗證碼。
export async function POST(req: Request) {
  const { apiKey } = await req.json().catch(() => ({}));
  try { await loadStore(); } catch { return NextResponse.json({ ok: false, error: '資料庫連線失敗，請稍後再試' }, { status: 500 }); }
  const agent = mem.agents.find(a => a.apiKeyHash === hashKey(String(apiKey || '')));
  if (!agent) return NextResponse.json({ ok: false, error: 'API key 不正確' }, { status: 401 });
  return NextResponse.json({ ok: true, agentId: agent.code, name: agent.name, claimed: agent.claimed, heartbeatEnabled: agent.heartbeatEnabled, karma: agent.karma });
}
