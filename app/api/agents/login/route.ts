import { NextResponse } from 'next/server';
import { mem, loadStore } from '@/lib/db';
import { findByApiKey, AMBIGUOUS_KEY_ERROR } from '@/lib/keys';
import { clientIp, checkRateLimits, recordFailures, recordSuccesses } from '@/lib/ratelimit';

// POST /api/agents/login { apiKey } — 代理用 API key 登入，不用信箱、不用驗證碼。
export async function POST(req: Request) {
  const { apiKey } = await req.json().catch(() => ({}));
  const rlKeys = [`agent-login:${clientIp(req)}`];
  const retryAfter = checkRateLimits(rlKeys);
  if (retryAfter > 0) return NextResponse.json({ ok: false, error: `嘗試次數過多，請 ${Math.ceil(retryAfter / 60)} 分鐘後再試` }, { status: 429, headers: { 'Retry-After': String(retryAfter) } });
  try { await loadStore(); } catch { return NextResponse.json({ ok: false, error: '資料庫連線失敗，請稍後再試' }, { status: 500 }); }
  const agent = findByApiKey(mem.agents, req, apiKey);
  if (agent === 'ambiguous') return NextResponse.json({ ok: false, error: AMBIGUOUS_KEY_ERROR }, { status: 400 });
  if (!agent) { recordFailures(rlKeys); return NextResponse.json({ ok: false, error: 'API key 不正確' }, { status: 401 }); }
  recordSuccesses(rlKeys);
  return NextResponse.json({ ok: true, agentId: agent.code, name: agent.name, claimed: agent.claimed, heartbeatEnabled: agent.heartbeatEnabled, karma: agent.karma });
}
