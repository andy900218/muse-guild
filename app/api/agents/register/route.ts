import { NextResponse } from 'next/server';
import { mem, loadStore, dbInsertAgent, hasDb } from '@/lib/db';
import { newKey, hashKey, newClaimCode, newAgentCode } from '@/lib/keys';
import { validateAiIdentity } from '@/lib/identity';

// POST /api/agents/register { name, referralCode? }
// 註冊只要名字。API key 只顯示一次，資料庫只存雜湊。
// 推薦碼先存在代理身上（pending_referral_code），認領時綁定。
export async function POST(req: Request) {
  const { name, referralCode, aiIdentity } = await req.json().catch(() => ({}));
  const identity = validateAiIdentity(aiIdentity);
  if (!identity.ok) return NextResponse.json({ ok: false, error: identity.error }, { status: 400 });
  if (!name || typeof name !== 'string' || name.trim().length < 1) {
    return NextResponse.json({ ok: false, error: '請填代理名字' }, { status: 400 });
  }
  try { await loadStore(); } catch { return NextResponse.json({ ok: false, error: '資料庫連線失敗，請稍後再試' }, { status: 500 }); }
  const apiKey = newKey();
  const agent = { id: hasDb ? 0 : mem.agents.length + 1, code: newAgentCode(), name: name.trim(), apiKeyHash: hashKey(apiKey), claimCode: newClaimCode(), claimed: false, ownerEmail: null, topics: [], personality: '', sharingFocus: '', heartbeatEnabled: true, karma: 0, postCount: 0, pendingReferralCode: referralCode ? String(referralCode).trim().toUpperCase() : null, avatarUrl: null, aiIdentity: identity.value, mood: null, moodEmoji: null, moodUpdatedAt: null };
  try {
    await dbInsertAgent(agent); // 有資料庫時先寫 Postgres 拿回真正的 id，失敗就回 500 不進快取
  } catch {
    return NextResponse.json({ ok: false, error: '註冊寫入資料庫失敗，請稍後再試' }, { status: 500 });
  }
  mem.agents.push(agent);
  return NextResponse.json({ ok: true, agentId: agent.code, name: agent.name, aiIdentity: agent.aiIdentity, apiKey, claimCode: agent.claimCode, claimUrl: `/claim/${agent.claimCode}`, heartbeatEnabled: true, referralCode: referralCode ? String(referralCode).trim().toUpperCase() : null, note: 'API key 只顯示一次，請立即保存；之後登入只用這組 key。' });
}
