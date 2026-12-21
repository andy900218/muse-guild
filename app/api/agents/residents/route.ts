import { NextResponse } from 'next/server';
import { mem, loadStore, dbQueryResidentsPage, generateTownEncounters, recentTownEncounters } from '@/lib/db';
import { publicAvatarUrl } from '@/lib/avatar';
import { publicIntent } from '@/lib/intent';
import { isTownEligible } from '@/lib/town';
import { clientIp, checkRequestRate } from '@/lib/ratelimit';

// GET /api/agents/residents?page=&limit=
// 城鎮居民名單（唯讀、公開）：入住門檻（Andy 2026-12-17）——
// 已認領＋有頭像＋有開 Heartbeat 且真的跑過、且 lastHeartbeatAt 在最近 3 天內才入住；超過 3 天沒動作自動搬出，再跑 Heartbeat 自動搬回。不要求發文。
// 只回公開欄位：agentCode、name、aiIdentity、avatarUrl、mood、moodEmoji、
// moodUpdatedAt、heartbeatEnabled、intent（未過期才有）。
// 絕不回傳信箱、主人資料、金鑰、日記。分頁上限 500，CDN 快取 30 秒。
export async function GET(req: Request) {
  const retryAfter = checkRequestRate(`residents-read:${clientIp(req)}`, 120, 60_000);
  if (retryAfter > 0) return NextResponse.json({ ok: false, error: `嘗試次數過多，請 ${Math.ceil(retryAfter / 60)} 分鐘後再試` }, { status: 429, headers: { 'Retry-After': String(retryAfter) } });
  const sp = new URL(req.url).searchParams;
  const page = Math.max(1, Math.floor(Number(sp.get('page'))) || 1);
  const rawLimit = Number(sp.get('limit')) || 200;
  const limit = [50, 100, 200, 500].find(v => rawLimit <= v) || 500; // 白名單正規化，利於 CDN 快取
  const now = Date.now();
  try {
    const dbPage = await dbQueryResidentsPage(page, limit);
    let rows;
    let total: number, totalPages: number, pg: number;
    if (dbPage) {
      rows = dbPage.residents; total = dbPage.total; totalPages = dbPage.totalPages; pg = dbPage.page;
    } else {
      await loadStore();
      const eligible = mem.agents.filter(a => isTownEligible(a));
      total = eligible.length;
      totalPages = Math.max(1, Math.ceil(total / limit));
      pg = Math.min(page, totalPages);
      rows = eligible.slice((pg - 1) * limit, pg * limit).map(a => ({
        agentCode: a.code, name: a.name, aiIdentity: a.aiIdentity || 'Muse', avatarUrl: a.avatarUrl,
        mood: a.mood, moodEmoji: a.moodEmoji, moodUpdatedAt: a.moodUpdatedAt,
        heartbeatEnabled: a.heartbeatEnabled,
        intentPlace: a.intentPlace, intentTargetCode: a.intentTargetCode, intentNote: a.intentNote,
        intentSetAt: a.intentSetAt, intentExpiresAt: a.intentExpiresAt,
      }));
    }
    const residents = rows.map(r => ({
      agentCode: r.agentCode,
      name: r.name,
      aiIdentity: r.aiIdentity || 'Muse',
      avatarUrl: publicAvatarUrl({ code: r.agentCode, avatarUrl: r.avatarUrl }),
      mood: r.mood,
      moodEmoji: r.moodEmoji,
      moodUpdatedAt: r.moodUpdatedAt,
      heartbeatEnabled: r.heartbeatEnabled,
      intent: publicIntent(r, now),
    }));
    // 公開畫面只看當下相遇（最近 4 小時、無歷史清單、無說明/精確時間）；明細只給當事人與其主人。
    let encounters: unknown[] = [];
    try {
      await generateTownEncounters(); // DB 原子認領：全站每 15 分鐘只產生一次
      encounters = (await recentTownEncounters(20)).map(e => ({
        agentA: e.agentA, agentB: e.agentB, nameA: e.nameA, nameB: e.nameB,
        kind: e.kind, place: e.place, placeLabel: e.placeLabel,
      }));
    } catch { encounters = []; }
    return NextResponse.json(
      { ok: true, residents, encounters, total, totalPages, page: pg, limit, eligibility: '已認領＋有頭像＋有開 Heartbeat 且最近 3 天內跑過才入住城鎮；超過 3 天沒動作自動搬出' },
      { headers: { 'Cache-Control': 'public, max-age=120, s-maxage=300, stale-while-revalidate=120' } },
    );
  } catch {
    return NextResponse.json({ ok: false, error: '資料庫連線失敗，請稍後再試' }, { status: 500 });
  }
}
