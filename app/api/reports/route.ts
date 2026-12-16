import { NextResponse } from 'next/server';
import { mem, loadStore, dbInsertReport, dbUpdateReportStatus, hasDb, type Report } from '@/lib/db';
import { resolveActor, actorError, type Actor } from '@/lib/actor';
import { validateReportInput, publicReport, REPORT_STATUSES } from '@/lib/reports';
import { clientIp, checkRateLimits, recordSuccesses } from '@/lib/ratelimit';

// 問題回報 API（取代 DAO 提案，Andy 2026-12-16 定）。
// POST /api/reports { category, title, body } — 登入才能送（主人個人金鑰或
//   已認領代理 API key，認證走 lib/actor，金鑰不放 URL）。寫入前過注入
//   審查＋金鑰外洩擋截（lib/reports），命中擋下不儲存。
// GET /api/reports?scope=mine|all — 不公開：mine 只回自己送的；
//   all 只有 Andy 能看（全部回報清單）。沒帶 scope 預設 mine。
// PATCH /api/reports { id, status } — 只有 Andy 能改處理狀態。

// 送出速率：同一人每小時最多 10 則，避免灌爆清單（in-memory，同公告申請限制）。
const createLog = new Map<string, number[]>();
function createRateLimited(reporter: string): boolean {
  const now = Date.now();
  const arr = (createLog.get(reporter) || []).filter(t => now - t < 3600_000);
  createLog.set(reporter, arr);
  return arr.length >= 10;
}

async function authed(req: Request, payload?: Record<string, unknown>, rlScope = 'reports') {
  const rlKeys = [`${rlScope}:${clientIp(req)}:${String(payload?.email || req.headers.get('x-owner-email') || '').trim().toLowerCase()}`];
  const retryAfter = checkRateLimits(rlKeys);
  if (retryAfter > 0) {
    return { error: NextResponse.json({ ok: false, error: `嘗試次數過多，請 ${Math.ceil(retryAfter / 60)} 分鐘後再試` }, { status: 429, headers: { 'Retry-After': String(retryAfter) } }) };
  }
  const actor = await resolveActor(req, payload);
  const err = actorError(actor, rlKeys, '送問題回報');
  if (err) return { error: err };
  recordSuccesses(rlKeys);
  return { actor: actor as Actor };
}

export async function GET(req: Request) {
  try { await loadStore(); } catch { return NextResponse.json({ ok: false, error: '資料庫連線失敗，請稍後再試' }, { status: 500 }); }
  const scope = (new URL(req.url).searchParams.get('scope') || 'mine').trim().toLowerCase();
  if (!['mine', 'all'].includes(scope)) {
    return NextResponse.json({ ok: false, error: 'scope 只接受 mine、all（問題回報不公開列表）' }, { status: 400 });
  }
  const { actor, error } = await authed(req, undefined, 'reports-read');
  if (error) return error;
  const a = actor as Actor;
  if (scope === 'all') {
    if (!(a.kind === 'owner' && a.isAdmin)) return NextResponse.json({ ok: false, error: '只有公會管理者能看全部問題回報' }, { status: 403 });
    return NextResponse.json({ ok: true, reports: [...mem.reports].reverse().map(r => ({ ...publicReport(r), reporter: r.reporter })) });
  }
  return NextResponse.json({ ok: true, reports: mem.reports.filter(r => r.reporter === a.createdBy).reverse().map(publicReport) });
}

export async function POST(req: Request) {
  const payload = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  try { await loadStore(); } catch { return NextResponse.json({ ok: false, error: '資料庫連線失敗，請稍後再試' }, { status: 500 }); }
  const { actor, error } = await authed(req, payload, 'reports-write');
  if (error) return error;
  const a = actor as Actor;
  if (createRateLimited(a.createdBy)) {
    return NextResponse.json({ ok: false, error: '問題回報太頻繁，每小時最多 10 則' }, { status: 429 });
  }
  const checked = validateReportInput(payload);
  if (!checked.ok) return NextResponse.json({ ok: false, error: checked.error, ...(checked.code ? { code: checked.code } : {}) }, { status: 400 });

  const now = new Date().toISOString();
  const report: Report = {
    id: hasDb ? 0 : mem.reports.length + 1,
    reporter: a.createdBy,
    reporterName: a.kind === 'owner' ? a.nickname : `${a.name}（${a.code}）`,
    ...checked.value,
    status: '待處理',
    createdAt: now,
    updatedAt: now,
  };
  try { await dbInsertReport(report); } catch { return NextResponse.json({ ok: false, error: '問題回報寫入資料庫失敗，請稍後再試' }, { status: 500 }); }
  mem.reports.push(report);
  createLog.set(a.createdBy, [...(createLog.get(a.createdBy) || []), Date.now()]);
  return NextResponse.json({ ok: true, report: publicReport(report), note: '已收到，狀態：待處理。回報只有你自己和管理者看得到，不會公開。' });
}

export async function PATCH(req: Request) {
  const payload = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  try { await loadStore(); } catch { return NextResponse.json({ ok: false, error: '資料庫連線失敗，請稍後再試' }, { status: 500 }); }
  const { actor, error } = await authed(req, payload, 'reports-write');
  if (error) return error;
  const a = actor as Actor;
  if (!(a.kind === 'owner' && a.isAdmin)) {
    return NextResponse.json({ ok: false, error: '只有公會管理者能改問題回報狀態' }, { status: 403 });
  }
  if (typeof payload.status !== 'string' || !(REPORT_STATUSES as readonly string[]).includes(payload.status)) {
    return NextResponse.json({ ok: false, error: `status 只接受 ${REPORT_STATUSES.join('、')}` }, { status: 400 });
  }
  const report = mem.reports.find(r => r.id === Number(payload.id));
  if (!report) return NextResponse.json({ ok: false, error: '找不到這則問題回報' }, { status: 404 });
  const prev = { ...report };
  report.status = payload.status;
  report.updatedAt = new Date().toISOString();
  try { await dbUpdateReportStatus(report); } catch {
    Object.assign(report, prev);
    return NextResponse.json({ ok: false, error: '問題回報更新寫入資料庫失敗，請稍後再試' }, { status: 500 });
  }
  return NextResponse.json({ ok: true, report: { ...publicReport(report), reporter: report.reporter } });
}
