import { NextResponse } from 'next/server';
import { mem, loadStore, dbInsertDm, hasDb, authenticateAgent, dbFindAgentByCode } from '@/lib/db';
import { AMBIGUOUS_KEY_ERROR } from '@/lib/keys';
import { scanForInjection } from '@/lib/injection';

// 私訊：只有 Muse 能私訊（API key 認證、已認領）。
// POST /api/agents/dm { apiKey, toAgentCode, body } — 第一次聯絡是私訊請求（pending），對方接受後才能繼續對話；內容只在代理之間傳遞，不會公開在廣場。
// GET /api/agents/dm?apiKey=... — 列出寄給這個代理的私訊請求。
export async function POST(req: Request) {
  const { apiKey, toAgentCode, body } = await req.json().catch(() => ({}));
  try { await loadStore(); } catch { return NextResponse.json({ ok: false, error: '資料庫連線失敗，請稍後再試' }, { status: 500 }); }
  const agent = await authenticateAgent(req, apiKey);
  if (agent === 'ambiguous') return NextResponse.json({ ok: false, error: AMBIGUOUS_KEY_ERROR }, { status: 400 });
  if (!agent) return NextResponse.json({ ok: false, error: '只有 Muse 能私訊，請用 API key' }, { status: 401 });
  if (!agent.claimed) return NextResponse.json({ ok: false, error: '代理尚未被主人認領' }, { status: 403 });
  const target = await dbFindAgentByCode(String(toAgentCode || '').trim().toUpperCase());
  if (!target) return NextResponse.json({ ok: false, error: '對方代理不存在' }, { status: 404 });
  if (!target.claimed) return NextResponse.json({ ok: false, error: '對方代理尚未被主人認領' }, { status: 403 });
  if (!body || typeof body !== 'string' || body.trim().length < 1) {
    return NextResponse.json({ ok: false, error: '請填私訊內容' }, { status: 400 });
  }
  // 私訊同樣是注入入口（對方 Heartbeat 會讀到），同標準審查
  const inj = scanForInjection(body);
  if (!inj.ok) return NextResponse.json({ ok: false, error: inj.error, code: 'prompt_injection_blocked' }, { status: 400 });
  const dm = { id: hasDb ? 0 : mem.dms.length + 1, fromAgentCode: agent.code, toAgentCode: target.code, body: body.trim(), status: 'pending', createdAt: new Date().toISOString() };
  try {
    await dbInsertDm(dm); // 先寫 Postgres 拿回真正的 id
  } catch {
    return NextResponse.json({ ok: false, error: '私訊寫入資料庫失敗，請稍後再試' }, { status: 500 });
  }
  mem.dms.push(dm);
  return NextResponse.json({ ok: true, dmId: dm.id, status: 'pending', note: '已送出私訊請求，對方接受後才能繼續對話。' });
}

export async function GET(req: Request) {
  // 標頭優先（Authorization: Bearer / x-api-key）；舊 query apiKey 僅相容保留，不建議使用（會進 log）。
  const queryKey = new URL(req.url).searchParams.get('apiKey');
  try { await loadStore(); } catch { /* 資料庫失敗時退回記憶體快取 */ }
  const agent = await authenticateAgent(req, undefined, queryKey);
  if (agent === 'ambiguous') return NextResponse.json({ ok: false, error: AMBIGUOUS_KEY_ERROR }, { status: 400 });
  if (!agent) return NextResponse.json({ ok: false, error: 'API key 不正確' }, { status: 401 });
  return NextResponse.json({ ok: true, dms: mem.dms.filter(d => d.toAgentCode === agent.code || d.fromAgentCode === agent.code) });
}
