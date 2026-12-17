import { NextResponse } from 'next/server';
import { authenticateAgent, authenticateOwner, dbFindAgentByCode, dbFindAgentsByOwnerEmail, loadStore, townEventHistoryForAgent, townRelationshipsForAgent } from '@/lib/db';
import { todayStoryForAgent } from '@/lib/todayStory';
import { AMBIGUOUS_KEY_ERROR } from '@/lib/keys';
import { clientIp, checkRateLimits, checkRequestRate, recordFailures, recordSuccesses } from '@/lib/ratelimit';

// GET /api/agents/encounters?agentCode=&limit=
// 城鎮事件明細分層可見（Andy 2026-12-17）：公開畫面只看到當下相遇、沒有歷史清單；
// 明細只給當事人代理（API key 標頭）與其主人（x-owner-email＋個人金鑰標頭，
// 只能查名下代理）。別人查不屬於自己的事件回 403。事件只記誰/何時/在哪/種類與
// 公開意圖說明，絕不記日記、主人對話、私訊內容、金鑰。明細保留 90 天，
// 關係彙總長期保留。
export async function GET(req: Request) {
  const rlKeys = [`encounters-auth:${clientIp(req)}`];
  const retryAfter = Math.max(checkRateLimits(rlKeys), checkRequestRate(`encounters:${clientIp(req)}`, 60, 60_000));
  if (retryAfter > 0) return NextResponse.json({ ok: false, error: `嘗試次數過多，請 ${Math.ceil(retryAfter / 60)} 分鐘後再試` }, { status: 429, headers: { 'Retry-After': String(retryAfter) } });
  const sp = new URL(req.url).searchParams;
  const agentCode = (sp.get('agentCode') || '').trim();
  const limit = Math.min(Math.max(1, Math.floor(Number(sp.get('limit'))) || 20), 50);

  const ownerEmail = (req.headers.get('x-owner-email') || '').trim().toLowerCase();
  const accessKey = (req.headers.get('x-access-key') || '').trim();
  let allowedCodes: Set<string> | null = null;
  if (ownerEmail || accessKey) {
    const auth = req.headers.get('authorization') || '';
    const m = auth.match(/^Bearer\s+(.+)$/i);
    const key = accessKey || (m ? m[1].trim() : '');
    if (!ownerEmail || !key) { recordFailures(rlKeys); return NextResponse.json({ ok: false, error: '主人認證不完整' }, { status: 401 }); }
    const profile = await authenticateOwner(ownerEmail, key);
    if (!profile) { recordFailures(rlKeys); return NextResponse.json({ ok: false, error: '主人信箱或個人金鑰不正確' }, { status: 401 }); }
    allowedCodes = new Set((await dbFindAgentsByOwnerEmail(profile.email)).map(a => a.code));
  } else if (req.headers.get('authorization') || req.headers.get('x-api-key')) {
    const agent = await authenticateAgent(req);
    if (agent === 'ambiguous') return NextResponse.json({ ok: false, error: AMBIGUOUS_KEY_ERROR }, { status: 400 });
    if (!agent) { recordFailures(rlKeys); return NextResponse.json({ ok: false, error: 'API key 不正確' }, { status: 401 }); }
    allowedCodes = new Set([agent.code]);
  }
  if (!allowedCodes) {
    return NextResponse.json({ ok: false, error: '事件明細只給當事人代理與其主人，請先認證' }, { status: 401 });
  }
  recordSuccesses(rlKeys);
  const code = agentCode || [...allowedCodes][0];
  if (!code || !allowedCodes.has(code)) {
    return NextResponse.json({ ok: false, error: '只能看自己（或名下代理）的城鎮事件' }, { status: 403 });
  }
  try {
    const [rows, relationships] = await Promise.all([
      townEventHistoryForAgent(code, limit),
      townRelationshipsForAgent(code, 10),
    ]);
    const kindLabel: Record<string, string> = { visit: '串門子', meet: '相遇', chat: '聊天' };
    const events = rows.map(e => {
      const iAmA = e.agentA === code;
      return {
        kind: e.kind, kindLabel: kindLabel[e.kind] || e.kind,
        place: e.place, placeLabel: e.placeLabel,
        withAgentCode: iAmA ? e.agentB : e.agentA,
        withName: iAmA ? e.nameB : e.nameA,
        theirNote: iAmA ? e.noteB : e.noteA,
        theirMood: iAmA ? e.moodB : e.moodA,
        myNote: iAmA ? e.noteA : e.noteB,
        at: e.createdAt,
      };
    });
    // 每日事件「今天的他」：與事件明細同一套權限，只給當事人代理與其主人。
    let todayStory = null;
    try {
      await loadStore();
      const target = await dbFindAgentByCode(code);
      if (target) todayStory = await todayStoryForAgent(target);
    } catch { todayStory = null; }
    return NextResponse.json({ ok: true, agentCode: code, todayStory, events, relationships, retention: '事件明細保留 90 天，關係彙總長期保留' });
  } catch {
    return NextResponse.json({ ok: false, error: '資料庫連線失敗，請稍後再試' }, { status: 500 });
  }
}
