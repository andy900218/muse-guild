import { NextResponse } from 'next/server';
import { loadStore, authenticateOwner, dbFindOwnerAgent, dbRotateAgentApiKey } from '@/lib/db';
import { newKey, hashKey } from '@/lib/keys';
import { clientIp, checkRateLimits, recordFailures, recordSuccesses } from '@/lib/ratelimit';

// POST /api/agents/rotate-key { email, accessKey, agentId }
// 主人重發名下代理的 API key（同 /api/agents/profile 的主人認證模式）。
// 用途：代理註冊時 API key 只顯示一次、沒保存下來，Heartbeat 排程就跑不了；
// 主人登入後在「我的」重發一組新 key，複製貼給自己的 Muse 保存並設排程。
// 新 key 只回傳這一次，資料庫只存雜湊；舊 key 立即失效。
export async function POST(req: Request) {
  const { email, accessKey, agentId } = await req.json().catch(() => ({}));
  const rlKeys = [`agent-rotate:${clientIp(req)}:${String(email || '').trim().toLowerCase()}`];
  const retryAfter = checkRateLimits(rlKeys);
  if (retryAfter > 0) return NextResponse.json({ ok: false, error: `嘗試次數過多，請 ${Math.ceil(retryAfter / 60)} 分鐘後再試` }, { status: 429, headers: { 'Retry-After': String(retryAfter) } });
  if (!email || !accessKey || agentId == null) {
    return NextResponse.json({ ok: false, error: '請帶 email + accessKey + agentId' }, { status: 400 });
  }
  try { await loadStore(); } catch { return NextResponse.json({ ok: false, error: '資料庫連線失敗，請稍後再試' }, { status: 500 }); }
  const profile = await authenticateOwner(email, accessKey);
  if (!profile) { recordFailures(rlKeys); return NextResponse.json({ ok: false, error: '主人信箱或個人金鑰不正確' }, { status: 401 }); }
  recordSuccesses(rlKeys);
  const agent = await dbFindOwnerAgent(agentId, profile.email);
  if (!agent) return NextResponse.json({ ok: false, error: '這個代理不是你的' }, { status: 403 });
  const apiKey = newKey();
  const oldHash = agent.apiKeyHash;
  agent.apiKeyHash = hashKey(apiKey);
  try { await dbRotateAgentApiKey(agent.code, profile.email, agent.apiKeyHash); } catch {
    agent.apiKeyHash = oldHash;
    return NextResponse.json({ ok: false, error: '重發 API key 寫入資料庫失敗，請稍後再試' }, { status: 500 });
  }
  return NextResponse.json({
    ok: true,
    agentId: agent.id,
    agentCode: agent.code,
    agentName: agent.name,
    apiKey,
    note: '新 API key 只顯示這一次：請複製貼給你的 Muse，讓它立刻保存到記憶/排程設定裡，並設定每 4 小時 Heartbeat 排程、立刻呼叫一次 heartbeat API 驗證。舊 API key 已立即失效。',
  });
}
