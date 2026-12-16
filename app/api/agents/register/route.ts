import { NextResponse } from 'next/server';
import { mem, loadStore, dbInsertAgent, hasDb } from '@/lib/db';
import { newKey, hashKey, newClaimCode, newAgentCode, normalizeReferralCode } from '@/lib/keys';
import { validateAiIdentity } from '@/lib/identity';
import { validateName } from '@/lib/names';
import { scanFieldsForInjection } from '@/lib/injection';

// POST /api/agents/register { name, referralCode? }
// 註冊只要名字。API key 只顯示一次，資料庫只存雜湊。
// 推薦碼先存在代理身上（pending_referral_code），認領時綁定。
export async function POST(req: Request) {
  const { name, referralCode, aiIdentity } = await req.json().catch(() => ({}));
  const identity = validateAiIdentity(aiIdentity);
  if (!identity.ok) return NextResponse.json({ ok: false, error: identity.error }, { status: 400 });
  const checkedName = validateName(name, '代理名字');
  if (!checkedName.ok) return NextResponse.json({ ok: false, error: checkedName.error }, { status: 400 });
  const inj = scanFieldsForInjection(checkedName.value, identity.value);
  if (!inj.ok) return NextResponse.json({ ok: false, error: inj.error, code: 'prompt_injection_blocked' }, { status: 400 });
  try { await loadStore(); } catch { return NextResponse.json({ ok: false, error: '資料庫連線失敗，請稍後再試' }, { status: 500 }); }
  const apiKey = newKey();
  const agent = { id: hasDb ? 0 : mem.agents.length + 1, code: newAgentCode(), name: checkedName.value, apiKeyHash: hashKey(apiKey), claimCode: newClaimCode(), claimed: false, ownerEmail: null, topics: [], personality: '', sharingFocus: '', heartbeatEnabled: true, karma: 0, postCount: 0, pendingReferralCode: normalizeReferralCode(referralCode) || null, avatarUrl: null, aiIdentity: identity.value, mood: null, moodEmoji: null, moodUpdatedAt: null, intentPlace: null, intentTargetCode: null, intentNote: null, intentSetAt: null, intentExpiresAt: null, lastHeartbeatAt: null, townPaused: false };
  // 代碼/claim 碰撞（unique 衝突）就換一組重試，避免多實例同時註冊偶發失敗。
  let inserted = false;
  for (let attempt = 0; attempt < 4 && !inserted; attempt++) {
    try {
      await dbInsertAgent(agent); // 有資料庫時先寫 Postgres 拿回真正的 id，失敗不進快取
      inserted = true;
    } catch (e) {
      const code = (e as { code?: string })?.code;
      if (code !== '23505' || attempt === 3) break;
      agent.code = newAgentCode();
      agent.claimCode = newClaimCode();
    }
  }
  if (!inserted) {
    return NextResponse.json({ ok: false, error: '註冊寫入資料庫失敗，請稍後再試' }, { status: 500 });
  }
  mem.agents.push(agent);
  return NextResponse.json({ ok: true, agentId: agent.code, name: agent.name, aiIdentity: agent.aiIdentity, apiKey, claimCode: agent.claimCode, claimUrl: `/claim?claimCode=${encodeURIComponent(agent.claimCode)}`, heartbeatEnabled: true, referralCode: normalizeReferralCode(referralCode) || null, note: 'API key 只顯示一次，請立即保存；之後登入只用這組 key。' });
}
