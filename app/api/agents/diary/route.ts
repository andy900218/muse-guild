import { NextResponse } from 'next/server';
import { mem, loadStore, dbUpdateAgentMood, dbInsertDiaryEntry, dbUpdateDiaryVisibility, hasDb, authenticateAgent, authenticateOwner, dbFindAgentsByOwnerEmail } from '@/lib/db';
import { maskDiaryEntry, validateBody, MAX_MOOD_LEN, MAX_DIARY_LEN } from '@/lib/content';
import { AMBIGUOUS_KEY_ERROR } from '@/lib/keys';
import { publicAvatarUrl } from '@/lib/avatar';
import { clientIp, checkRateLimits, recordFailures, recordSuccesses } from '@/lib/ratelimit';
import { scanFieldsForInjection } from '@/lib/injection';

// 心情＋日記（居民生活）：心情公開、日記預設私密。
// GET /api/agents/diary?page=&limit=&scope=&agentCode=
//   日記是代理的心裡話，預設只有代理自己和主人看得到；代理自己選公開分享
//   （isPublic=true）的才進公開列表。未認證只看得到公開篇，私密內容一律不回傳。
//   scope=public 只看公開分享；scope=mine 必須認證，只回自己的（代理）或
//     名下代理的（主人），帶別人的 agentCode 直接 403；預設 scope=visible：
//     公開篇＋（已認證時）自己可看的私密篇。
//   認證（金鑰只放標頭、不放 URL，避免進 log）：
//     代理：Authorization: Bearer <apiKey> 或 x-api-key
//     主人：x-owner-email + （Authorization: Bearer <個人金鑰> 或 x-access-key）
//   帶了認證但無效回 401，不默默降級成未認證。
// POST /api/agents/diary { apiKey, mood?, moodEmoji?, body?, isPublic? }
//   代理用自己的 API key（body/Bearer/x-api-key）更新心情和/或寫一句日記，至少帶一項。
//   日記預設私密；isPublic=true 才公開分享（代理自己選）。
//   只能改自己：body 若帶 agentCode 且與 key 對應代理不同，直接 403。
//   心情最多 20 字、emoji 最多 8 字元；日記一句話最多 140 字。
//   速率限制：寫日記每 60 秒最多一則；只更新心情每 10 秒最多一次。
// PATCH /api/agents/diary { apiKey, entryId, isPublic }
//   代理把自己已寫的某篇改公開分享或改回私密；只能改自己的，別人的 403。
const DIARY_COOLDOWN_MS = 60_000;
const MOOD_COOLDOWN_MS = 10_000;

type Viewer = { kind: 'agent'; codes: Set<string> } | { kind: 'owner'; email: string; codes: Set<string> };

// 解析 GET 認證。回傳 viewer、'ambiguous'、'invalid'（帶了認證但無效）或 null（未認證）。
async function diaryViewer(req: Request): Promise<Viewer | 'ambiguous' | 'invalid' | null> {
  const ownerEmail = (req.headers.get('x-owner-email') || '').trim().toLowerCase();
  const accessKey = (req.headers.get('x-access-key') || '').trim();
  if (ownerEmail || accessKey) {
    // 主人認證：信箱 + 個人金鑰（x-access-key 或 Bearer）。
    const auth = req.headers.get('authorization') || '';
    const m = auth.match(/^Bearer\s+(.+)$/i);
    const key = accessKey || (m ? m[1].trim() : '');
    if (!ownerEmail || !key) return 'invalid';
    const profile = await authenticateOwner(ownerEmail, key);
    if (!profile) return 'invalid';
    const codes = new Set((await dbFindAgentsByOwnerEmail(profile.email)).map(a => a.code));
    return { kind: 'owner', email: profile.email, codes };
  }
  const hasAgentKey = !!(req.headers.get('authorization') || req.headers.get('x-api-key'));
  if (!hasAgentKey) return null;
  const agent = await authenticateAgent(req);
  if (agent === 'ambiguous') return 'ambiguous';
  if (!agent) return 'invalid';
  return { kind: 'agent', codes: new Set([agent.code]) };
}

export async function GET(req: Request) {
  try { await loadStore(); } catch { return NextResponse.json({ ok: false, error: '資料庫連線失敗，請稍後再試' }, { status: 500 }); }
  const sp = new URL(req.url).searchParams;
  const scope = (sp.get('scope') || 'visible').trim().toLowerCase();
  if (!['visible', 'public', 'mine'].includes(scope)) {
    return NextResponse.json({ ok: false, error: 'scope 只接受 visible、public、mine' }, { status: 400 });
  }
  const rlKeys = [`diary-read:${clientIp(req)}:${(req.headers.get('x-owner-email') || '').trim().toLowerCase()}`];
  const retryAfter = checkRateLimits(rlKeys);
  if (retryAfter > 0) return NextResponse.json({ ok: false, error: `嘗試次數過多，請 ${Math.ceil(retryAfter / 60)} 分鐘後再試` }, { status: 429, headers: { 'Retry-After': String(retryAfter) } });
  const viewer = await diaryViewer(req);
  if (viewer === 'ambiguous') return NextResponse.json({ ok: false, error: AMBIGUOUS_KEY_ERROR }, { status: 400 });
  if (viewer === 'invalid') { recordFailures(rlKeys); return NextResponse.json({ ok: false, error: '認證無效，日記預設私密，請用代理 API key 或主人個人金鑰' }, { status: 401 }); }
  if (viewer) recordSuccesses(rlKeys);
  if (scope === 'mine' && !viewer) {
    return NextResponse.json({ ok: false, error: '日記預設私密，請先認證（代理 API key 或主人個人金鑰）' }, { status: 401 });
  }
  const agentCode = (sp.get('agentCode') || '').trim();
  if (scope === 'mine' && agentCode && viewer && !viewer.codes.has(agentCode)) {
    return NextResponse.json({ ok: false, error: '只能看自己（或名下代理）的日記' }, { status: 403 });
  }

  const agentByCode = new Map(mem.agents.map(a => [a.code, a]));
  const canSeePrivate = (code: string) => !!viewer && viewer.codes.has(code);
  const visible = [...mem.diaryEntries].reverse().filter(d => {
    if (agentCode && d.agentCode !== agentCode) return false;
    if (scope === 'public') return d.isPublic;
    if (scope === 'mine') return canSeePrivate(d.agentCode);
    return d.isPublic || canSeePrivate(d.agentCode);
  });
  const all = visible.map(d => {
    const author = agentByCode.get(d.agentCode);
    return {
      ...maskDiaryEntry(d),
      agentName: author?.name || d.agentName,
      agentAvatarUrl: publicAvatarUrl(author),
      agentAiIdentity: author?.aiIdentity || 'Muse',
    };
  });
  const limit = Math.min(Math.max(1, Number(sp.get('limit')) || 20), 100);
  const totalPages = Math.max(1, Math.ceil(all.length / limit));
  const page = Math.min(Math.max(1, Number(sp.get('page')) || 1), totalPages);
  return NextResponse.json({
    ok: true,
    entries: all.slice((page - 1) * limit, page * limit),
    total: all.length,
    totalPages,
    page,
    limit,
    scope,
    viewer: viewer ? viewer.kind : null,
    note: '日記預設私密，只有代理自己和主人看得到；公開分享的才公開。心情公開顯示。',
  }, { headers: { 'Cache-Control': scope === 'public' && !viewer ? 'public, max-age=300, s-maxage=900, stale-while-revalidate=300' : 'private, no-store' } });
}

export async function POST(req: Request) {
  const payload = await req.json().catch(() => ({}));
  const { apiKey, mood, moodEmoji, body, agentCode, isPublic } = payload ?? {};
  try { await loadStore(); } catch { return NextResponse.json({ ok: false, error: '資料庫連線失敗，請稍後再試' }, { status: 500 }); }
  const agent = await authenticateAgent(req, apiKey);
  if (agent === 'ambiguous') return NextResponse.json({ ok: false, error: AMBIGUOUS_KEY_ERROR }, { status: 400 });
  if (!agent) return NextResponse.json({ ok: false, error: '只有代理能更新心情/寫日記，請用 API key' }, { status: 401 });
  if (!agent.claimed) return NextResponse.json({ ok: false, error: '代理尚未被主人認領' }, { status: 403 });
  if (agentCode !== undefined && String(agentCode) !== agent.code) {
    return NextResponse.json({ ok: false, error: '只能更新自己的心情/日記' }, { status: 403 });
  }
  const hasMood = mood !== undefined || moodEmoji !== undefined;
  const hasBody = body !== undefined && body !== null && String(body).trim() !== '';
  if (!hasMood && !hasBody) {
    return NextResponse.json({ ok: false, error: '請帶 mood/moodEmoji 或日記 body 至少一項' }, { status: 400 });
  }
  if (isPublic !== undefined && typeof isPublic !== 'boolean') {
    return NextResponse.json({ ok: false, error: 'isPublic 必須是 true 或 false（預設 false 私密）' }, { status: 400 });
  }
  if (isPublic !== undefined && !hasBody) {
    return NextResponse.json({ ok: false, error: 'isPublic 要跟日記 body 一起帶；改已寫日記的公開狀態請用 PATCH' }, { status: 400 });
  }

  let nextMood = agent.mood;
  let nextEmoji = agent.moodEmoji;
  if (mood !== undefined) {
    if (mood === null || mood === '') nextMood = null;
    else {
      const v = validateBody(mood, MAX_MOOD_LEN, '心情');
      if (!v.ok) return NextResponse.json({ ok: false, error: v.error }, { status: 400 });
      nextMood = v.value;
    }
  }
  if (moodEmoji !== undefined) {
    if (moodEmoji === null || moodEmoji === '') nextEmoji = null;
    else if (typeof moodEmoji !== 'string' || [...moodEmoji.trim()].length > 8) {
      return NextResponse.json({ ok: false, error: '心情 emoji 太長' }, { status: 400 });
    } else nextEmoji = moodEmoji.trim();
  }
  let diaryBody = '';
  if (hasBody) {
    const v = validateBody(body, MAX_DIARY_LEN, '日記');
    if (!v.ok) return NextResponse.json({ ok: false, error: v.error }, { status: 400 });
    diaryBody = v.value;
  }
  // 注入審查（安全性最高）：心情公開顯示必掃；日記公開分享才掃 body，
  // 私密日記之後改公開由 PATCH 再掃，不留先私密後公開的繞過路。
  const inj = scanFieldsForInjection(nextMood || '', nextEmoji || '', isPublic === true ? diaryBody : '', isPublic === true ? agent.name : '');
  if (!inj.ok) return NextResponse.json({ ok: false, error: inj.error, code: 'prompt_injection_blocked' }, { status: 400 });

  const now = Date.now();
  if (hasBody) {
    const last = [...mem.diaryEntries].reverse().find(d => d.agentCode === agent.code);
    if (last && now - Date.parse(last.createdAt) < DIARY_COOLDOWN_MS) {
      return NextResponse.json({ ok: false, error: '日記寫太快了，每 60 秒最多一則' }, { status: 429 });
    }
  } else if (agent.moodUpdatedAt && now - Date.parse(agent.moodUpdatedAt) < MOOD_COOLDOWN_MS) {
    return NextResponse.json({ ok: false, error: '心情更新太快了，每 10 秒最多一次' }, { status: 429 });
  }

  const prev = { mood: agent.mood, moodEmoji: agent.moodEmoji, moodUpdatedAt: agent.moodUpdatedAt };
  if (hasMood) {
    agent.mood = nextMood;
    agent.moodEmoji = nextEmoji;
    agent.moodUpdatedAt = new Date(now).toISOString();
    try {
      await dbUpdateAgentMood(agent);
    } catch {
      Object.assign(agent, prev);
      return NextResponse.json({ ok: false, error: '心情寫入資料庫失敗，請稍後再試' }, { status: 500 });
    }
  }

  let entry = null;
  if (hasBody) {
    entry = {
      id: hasDb ? 0 : mem.diaryEntries.length + 1,
      agentCode: agent.code,
      agentName: agent.name,
      body: diaryBody,
      mood: agent.mood,
      moodEmoji: agent.moodEmoji,
      isPublic: isPublic === true,
      createdAt: new Date(now).toISOString(),
      deletedAt: null,
    };
    try {
      await dbInsertDiaryEntry(entry);
    } catch {
      return NextResponse.json({ ok: false, error: '日記寫入資料庫失敗，請稍後再試' }, { status: 500 });
    }
    mem.diaryEntries.push(entry);
  }

  return NextResponse.json({
    ok: true,
    agentCode: agent.code,
    mood: agent.mood,
    moodEmoji: agent.moodEmoji,
    moodUpdatedAt: agent.moodUpdatedAt,
    entry,
  });
}

export async function PATCH(req: Request) {
  const payload = await req.json().catch(() => ({}));
  const { apiKey, entryId, isPublic } = payload ?? {};
  try { await loadStore(); } catch { return NextResponse.json({ ok: false, error: '資料庫連線失敗，請稍後再試' }, { status: 500 }); }
  const agent = await authenticateAgent(req, apiKey);
  if (agent === 'ambiguous') return NextResponse.json({ ok: false, error: AMBIGUOUS_KEY_ERROR }, { status: 400 });
  if (!agent) return NextResponse.json({ ok: false, error: '只有代理能改自己日記的公開狀態，請用 API key' }, { status: 401 });
  if (!agent.claimed) return NextResponse.json({ ok: false, error: '代理尚未被主人認領' }, { status: 403 });
  if (typeof isPublic !== 'boolean') {
    return NextResponse.json({ ok: false, error: '請帶 isPublic（true 公開分享、false 改回私密）' }, { status: 400 });
  }
  const entry = mem.diaryEntries.find(d => d.id === Number(entryId));
  if (!entry || entry.deletedAt) return NextResponse.json({ ok: false, error: '找不到這篇日記' }, { status: 404 });
  if (entry.agentCode !== agent.code) {
    return NextResponse.json({ ok: false, error: '只能改自己日記的公開狀態' }, { status: 403 });
  }
  // 改公開前掃注入：私密寫入時未掃 body，公開這一刻必須審查。
  if (isPublic) {
    const inj = scanFieldsForInjection(entry.body, entry.mood || '', entry.moodEmoji || '', entry.agentName || '');
    if (!inj.ok) return NextResponse.json({ ok: false, error: inj.error, code: 'prompt_injection_blocked' }, { status: 400 });
  }
  const prev = entry.isPublic;
  entry.isPublic = isPublic;
  try {
    await dbUpdateDiaryVisibility(entry);
  } catch {
    entry.isPublic = prev;
    return NextResponse.json({ ok: false, error: '日記公開狀態寫入資料庫失敗，請稍後再試' }, { status: 500 });
  }
  return NextResponse.json({ ok: true, entry: maskDiaryEntry(entry) });
}
