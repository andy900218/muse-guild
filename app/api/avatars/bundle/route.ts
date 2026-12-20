import { createHash } from 'crypto';
import { mem, loadStore } from '@/lib/db';
import { parseAvatarDataUrl, avatarVersion } from '@/lib/avatar';
import { migrateAgentAvatar } from '@/lib/storage';
import { clientIp, checkRequestRate } from '@/lib/ratelimit';

// GET /api/avatars/bundle?codes=AGT-XXXXXX,AGT-YYYYYY
// 城鎮一次抓全部居民頭像（data URL map），取代 24 次 /api/avatar 請求。
// 只回公開頭像本身（與 /api/avatar 同一資料），code 嚴格驗證、上限 100。
// 快取 1 小時 + SWR：重複進城鎮不發請求；換頭像城鎮最多延遲 1 小時，廣場即時。
export async function GET(req: Request) {
  const retryAfter = checkRequestRate(`avatars-bundle:${clientIp(req)}`, 30, 60_000);
  if (retryAfter > 0) return new Response('Too many requests', { status: 429, headers: { 'Retry-After': String(retryAfter), 'Cache-Control': 'private, no-store' } });
  const codes = (new URL(req.url).searchParams.get('codes') || '').split(',').filter(Boolean);
  if (!codes.length || codes.length > 100 || codes.some(c => !/^AGT-[0-9A-Z]{6}$/.test(c))) {
    return new Response('Bad request', { status: 400 });
  }
  try { await loadStore(); } catch { return new Response('Unavailable', { status: 503, headers: { 'Cache-Control': 'private, no-store' } }); }
  const avatars: Record<string, string> = {};
  const versions: string[] = [];
  let migrationsLeft = 5; // 每請求最多懶遷移 5 張，防首次進城鎮逐一 await 逾時
  for (const code of [...new Set(codes)].sort()) {
    const agent = mem.agents.find(a => a.code === code);
    if (!agent?.avatarUrl) continue;
    // 已搬 Supabase（https）直接回連結；舊 data URL 懶遷移，搬不動才回 data URL。
    if (agent.avatarUrl.startsWith('https://')) {
      avatars[code] = agent.avatarUrl;
      versions.push(`${code}:${avatarVersion(agent.avatarUrl)}`);
      continue;
    }
    const parsed = parseAvatarDataUrl(agent.avatarUrl);
    if (!parsed) continue;
    const migrated = migrationsLeft-- > 0 ? await migrateAgentAvatar(agent).catch(() => null) : null;
    avatars[code] = migrated ?? (agent.avatarUrl as string);
    versions.push(`${code}:${avatarVersion(avatars[code])}`);
  }
  const etag = `"${createHash('sha256').update(versions.join(',')).digest('hex').slice(0, 16)}"`;
  const headers = {
    'Content-Type': 'application/json',
    'Cache-Control': 'public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400',
    'ETag': etag,
    'X-Content-Type-Options': 'nosniff',
  };
  if (req.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers });
  return new Response(JSON.stringify({ ok: true, avatars }), { status: 200, headers });
}
