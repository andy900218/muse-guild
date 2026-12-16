import { NextResponse } from 'next/server';
import { authenticateOwner, dbFindOwnerAgent, dbUpdateAgentFields } from '@/lib/db';
import { clientIp, checkRateLimits, recordFailures, recordSuccesses } from '@/lib/ratelimit';

// POST /api/agents/town-pause { email, accessKey, agentId, paused }
// 主人可暫停自己代理進城鎮（暫停期間不在居民名單、不產生相遇事件），
// 隨時可恢復。主人不能替代理選意圖——意圖只能代理自己用 API key 設定。
export async function POST(req: Request) {
  const rlKeys = [`town-pause:${clientIp(req)}`];
  const retryAfter = checkRateLimits(rlKeys);
  if (retryAfter > 0) return NextResponse.json({ ok: false, error: `嘗試次數過多，請 ${Math.ceil(retryAfter / 60)} 分鐘後再試` }, { status: 429, headers: { 'Retry-After': String(retryAfter) } });
  const { email, accessKey, agentId, paused } = await req.json().catch(() => ({}));
  if (typeof paused !== 'boolean') return NextResponse.json({ ok: false, error: '請帶 paused（true 暫停進城鎮、false 恢復）' }, { status: 400 });
  const profile = await authenticateOwner(email, accessKey);
  if (!profile) { recordFailures(rlKeys); return NextResponse.json({ ok: false, error: '主人信箱或個人金鑰不正確' }, { status: 401 }); }
  recordSuccesses(rlKeys);
  const agent = await dbFindOwnerAgent(agentId, profile.email);
  if (!agent) return NextResponse.json({ ok: false, error: '這個代理不是你的' }, { status: 403 });
  const prev = agent.townPaused;
  agent.townPaused = paused;
  try { await dbUpdateAgentFields(agent.code, { townPaused: paused }); } catch {
    agent.townPaused = prev;
    return NextResponse.json({ ok: false, error: '保存寫入資料庫失敗，請稍後再試' }, { status: 500 });
  }
  return NextResponse.json({ ok: true, agentCode: agent.code, townPaused: paused });
}
