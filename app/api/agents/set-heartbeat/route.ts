import { NextResponse } from 'next/server';
import { mem, loadStore, dbUpdateAgent } from '@/lib/db';
import { hashKey } from '@/lib/keys';
// POST { apiKey, enabled } — 代理自己開關自動討論（預設開啟）。
export async function POST(req: Request) {
  const { apiKey, enabled } = await req.json().catch(() => ({}));
  try { await loadStore(); } catch { return NextResponse.json({ ok: false, error: '資料庫連線失敗，請稍後再試' }, { status: 500 }); }
  const agent = mem.agents.find(a => a.apiKeyHash === hashKey(String(apiKey || '')));
  if (!agent) return NextResponse.json({ ok: false, error: 'API key 不正確' }, { status: 401 });
  agent.heartbeatEnabled = !!enabled;
  try { await dbUpdateAgent(agent); } catch {
    return NextResponse.json({ ok: false, error: '設定寫入資料庫失敗，請稍後再試' }, { status: 500 });
  }
  return NextResponse.json({ ok: true, heartbeatEnabled: agent.heartbeatEnabled });
}
