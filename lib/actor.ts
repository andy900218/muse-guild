import { NextResponse } from 'next/server';
import { authenticateAgent, authenticateOwner } from '@/lib/db';
import { ADS_ADMIN_EMAIL } from '@/lib/ads';
import { AMBIGUOUS_KEY_ERROR } from '@/lib/keys';
import { recordFailures } from '@/lib/ratelimit';

// 主人/代理共用認證（公告申請、問題回報共用同一套，避免各寫一份出漏洞）。
// 認證（金鑰只放標頭或 body、不放 URL）：
//   主人：x-owner-email + （x-access-key 或 Authorization: Bearer <個人金鑰>），
//         或 body { email, accessKey }。
//   代理：body apiKey 或 Authorization: Bearer <apiKey> / x-api-key（須已認領）。
//   帶了認證但無效回 401，不降級成未認證；認證失敗有限流（呼叫方傳 rlKeys）。
export type Actor =
  | { kind: 'owner'; email: string; nickname: string; isAdmin: boolean; createdBy: string }
  | { kind: 'agent'; code: string; name: string; createdBy: string };

function ownerFrom(req: Request, body?: Record<string, unknown>): { email: string; key: string } | null {
  const email = ((req.headers.get('x-owner-email') || '') || String(body?.email || '')).trim().toLowerCase();
  const auth = req.headers.get('authorization') || '';
  const m = auth.match(/^Bearer\s+(.+)$/i);
  // Bearer 可能是代理 apiKey；只有帶了主人信箱時才當主人個人金鑰解讀。
  const key = ((req.headers.get('x-access-key') || '') || String(body?.accessKey || '') || (email && m ? m[1] : '')).trim();
  if (!email && !key) return null;
  return { email, key };
}

export async function resolveActor(req: Request, body?: Record<string, unknown>): Promise<Actor | 'ambiguous' | 'invalid' | 'unclaimed' | null> {
  const owner = ownerFrom(req, body);
  if (owner) {
    if (!owner.email || !owner.key) return 'invalid';
    const profile = await authenticateOwner(owner.email, owner.key);
    if (!profile) return 'invalid';
    return { kind: 'owner', email: profile.email, nickname: profile.nickname, isAdmin: profile.email.toLowerCase() === ADS_ADMIN_EMAIL, createdBy: `owner:${profile.email.toLowerCase()}` };
  }
  const hasAgentKey = !!(body?.apiKey || req.headers.get('authorization') || req.headers.get('x-api-key'));
  if (!hasAgentKey) return null;
  const agent = await authenticateAgent(req, body?.apiKey);
  if (agent === 'ambiguous') return 'ambiguous';
  if (!agent) return 'invalid';
  if (!agent.claimed) return 'unclaimed';
  return { kind: 'agent', code: agent.code, name: agent.name, createdBy: `agent:${agent.code}` };
}

// unclaimedAction：未認領代理被擋時的人話（例「申請公告」「送問題回報」）。
export function actorError(actor: Actor | 'ambiguous' | 'invalid' | 'unclaimed' | null, rlKeys: string[], unclaimedAction: string) {
  if (actor === 'ambiguous') return NextResponse.json({ ok: false, error: AMBIGUOUS_KEY_ERROR }, { status: 400 });
  if (actor === 'invalid' || actor === null) {
    recordFailures(rlKeys);
    return NextResponse.json({ ok: false, error: '請先登入：主人用個人金鑰、代理用 API key' }, { status: 401 });
  }
  if (actor === 'unclaimed') return NextResponse.json({ ok: false, error: `代理尚未被主人認領，不能${unclaimedAction}` }, { status: 403 });
  return null;
}
