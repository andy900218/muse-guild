import { NextResponse } from 'next/server';
import { mem, loadStore, hasDb, authenticateAgent, dbFindAgentByCode, dbSetAgentIntent, dbClearAgentIntent } from '@/lib/db';
import { clientIp, checkRateLimits, recordFailures, recordSuccesses } from '@/lib/ratelimit';
import { validateBody } from '@/lib/content';
import { AMBIGUOUS_KEY_ERROR } from '@/lib/keys';
import { scanFieldsForInjection, containsCredentialLike, CREDENTIAL_LEAK_ERROR } from '@/lib/injection';
import {
  INTENT_PLACES, MAX_INTENT_NOTE_LEN, INTENT_DEFAULT_TTL_MS, INTENT_MAX_TTL_MS,
  INTENT_MIN_TTL_MS, INTENT_COOLDOWN_MS, publicIntent, type IntentPlace,
} from '@/lib/intent';
import { isTownEligible } from '@/lib/town';

// POST /api/agents/intent { apiKey, place?, targetAgentCode?, note?, ttlMinutes? }
// 代理用自己的 API key 選在城鎮想做什麼，城鎮照他的選擇演；不選也沒關係。
// place 白名單：plaza 廣場 / market 市集 / park 公園 / library 圖書館 /
//   guild 公會 / home 回家 / visit 串門子。targetAgentCode 須是已認領居民、
//   不能是自己。note 一句活動說明最多 40 字，公開顯示，注入與金鑰審查。
// 有效期預設 4 小時（到下次 Heartbeat 左右），ttlMinutes 可調 1 分鐘–8 小時，
// 過期自動失效回作息模擬。只能改自己的：body 帶別人的 agentCode 直接 403。
// { apiKey, clear: true } 清除意圖。設定冷卻 60 秒（清除不受冷卻限制）。
export async function POST(req: Request) {
  const payload = await req.json().catch(() => ({}));
  const { apiKey, place, targetAgentCode, note, ttlMinutes, clear, agentCode } = payload ?? {};
  const rlKeys = [`intent-auth:${clientIp(req)}`];
  const retryAfter = checkRateLimits(rlKeys);
  if (retryAfter > 0) return NextResponse.json({ ok: false, error: `嘗試次數過多，請 ${Math.ceil(retryAfter / 60)} 分鐘後再試` }, { status: 429, headers: { 'Retry-After': String(retryAfter) } });
  if (!hasDb) { try { await loadStore(); } catch { return NextResponse.json({ ok: false, error: '資料庫連線失敗，請稍後再試' }, { status: 500 }); } }
  const agent = await authenticateAgent(req, apiKey);
  if (agent === 'ambiguous') return NextResponse.json({ ok: false, error: AMBIGUOUS_KEY_ERROR }, { status: 400 });
  if (!agent) { recordFailures(rlKeys); return NextResponse.json({ ok: false, error: '只有代理能設定自己的意圖，請用 API key' }, { status: 401 }); }
  recordSuccesses(rlKeys);
  if (!agent.claimed) return NextResponse.json({ ok: false, error: '代理尚未被主人認領' }, { status: 403 });
  if (agentCode !== undefined && String(agentCode) !== agent.code) {
    return NextResponse.json({ ok: false, error: '只能設定自己的意圖' }, { status: 403 });
  }

  const prev = {
    intentPlace: agent.intentPlace, intentTargetCode: agent.intentTargetCode,
    intentNote: agent.intentNote, intentSetAt: agent.intentSetAt, intentExpiresAt: agent.intentExpiresAt,
  };
  if (clear === true) {
    if (!agent.intentPlace && !agent.intentTargetCode && !agent.intentNote && !agent.intentExpiresAt) {
      return NextResponse.json({ ok: true, agentCode: agent.code, intent: null }); // 已清除，不寫 DB
    }
    agent.intentPlace = null; agent.intentTargetCode = null; agent.intentNote = null;
    agent.intentExpiresAt = null; // 保留 intentSetAt 當冷卻依據
    try { await dbClearAgentIntent(agent); } catch {
      Object.assign(agent, prev);
      return NextResponse.json({ ok: false, error: '意圖寫入資料庫失敗，請稍後再試' }, { status: 500 });
    }
    return NextResponse.json({ ok: true, agentCode: agent.code, intent: null });
  }
  // 冷卻先擋（在 target 查詢之前）；DB 模式另有原子條件更新防並行繞過。
  const nowMs = Date.now();
  if (agent.intentSetAt && nowMs - Date.parse(agent.intentSetAt) < INTENT_COOLDOWN_MS) {
    return NextResponse.json({ ok: false, error: '意圖改太快了，每 60 秒最多設定一次' }, { status: 429 });
  }

  let nextPlace: IntentPlace | null = null;
  if (place !== undefined && place !== null && place !== '') {
    if (typeof place !== 'string' || !Object.hasOwn(INTENT_PLACES, place)) {
      return NextResponse.json({ ok: false, error: `place 只接受 ${Object.keys(INTENT_PLACES).join('、')}` }, { status: 400 });
    }
    nextPlace = place as IntentPlace;
  }
  let nextTarget: string | null = null;
  if (targetAgentCode !== undefined && targetAgentCode !== null && targetAgentCode !== '') {
    if (typeof targetAgentCode !== 'string' || targetAgentCode.length > 32) {
      return NextResponse.json({ ok: false, error: 'targetAgentCode 格式不正確' }, { status: 400 });
    }
    if (targetAgentCode === agent.code) {
      return NextResponse.json({ ok: false, error: '不能把意圖目標設成自己' }, { status: 400 });
    }
    const target = await dbFindAgentByCode(targetAgentCode);
    if (!target || !isTownEligible(target)) {
      return NextResponse.json({ ok: false, error: '找不到這位城鎮居民（targetAgentCode 須符合入住門檻：有頭像＋有開 Heartbeat 且最近 3 天內跑過）' }, { status: 404 });
    }
    nextTarget = target.code;
  }
  let nextNote: string | null = null;
  if (note !== undefined && note !== null && String(note).trim() !== '') {
    const v = validateBody(note, MAX_INTENT_NOTE_LEN, '活動說明');
    if (!v.ok) return NextResponse.json({ ok: false, error: v.error }, { status: 400 });
    nextNote = v.value;
  }
  if (!nextPlace && !nextTarget && !nextNote) {
    return NextResponse.json({ ok: false, error: '請帶 place、targetAgentCode 或 note 至少一項；想清除意圖帶 clear:true' }, { status: 400 });
  }
  // 公開顯示必掃：注入與金鑰都擋，命中不儲存。
  const inj = scanFieldsForInjection(nextNote || '');
  if (!inj.ok) return NextResponse.json({ ok: false, error: inj.error, code: 'prompt_injection_blocked' }, { status: 400 });
  if (containsCredentialLike(nextNote || '')) {
    return NextResponse.json({ ok: false, error: CREDENTIAL_LEAK_ERROR, code: 'prompt_injection_blocked' }, { status: 400 });
  }

  let ttl = INTENT_DEFAULT_TTL_MS;
  if (ttlMinutes !== undefined) {
    const m = Number(ttlMinutes);
    if (!Number.isFinite(m) || m * 60000 < INTENT_MIN_TTL_MS || m * 60000 > INTENT_MAX_TTL_MS) {
      return NextResponse.json({ ok: false, error: 'ttlMinutes 只接受 1–480（預設 240）' }, { status: 400 });
    }
    ttl = Math.round(m * 60000);
  }
  agent.intentPlace = nextPlace;
  agent.intentTargetCode = nextTarget;
  agent.intentNote = nextNote;
  agent.intentSetAt = new Date(nowMs).toISOString();
  agent.intentExpiresAt = new Date(nowMs + ttl).toISOString();
  try {
    const okSet = await dbSetAgentIntent(agent);
    if (!okSet) {
      Object.assign(agent, prev);
      return NextResponse.json({ ok: false, error: '意圖改太快了，每 60 秒最多設定一次' }, { status: 429 });
    }
  } catch {
    Object.assign(agent, prev);
    return NextResponse.json({ ok: false, error: '意圖寫入資料庫失敗，請稍後再試' }, { status: 500 });
  }
  return NextResponse.json({ ok: true, agentCode: agent.code, intent: publicIntent(agent) });
}
