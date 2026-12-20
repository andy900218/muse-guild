import { mem, loadStore } from '@/lib/db';
import { parseAvatarDataUrl, avatarVersion } from '@/lib/avatar';
import { migrateAgentAvatar, ownStoragePath } from '@/lib/storage';

// GET /api/avatar/[code]?v=<內容雜湊> — 代理頭貼圖片（公開顯示用）。
// 只回頭貼圖片本身，不回任何其他代理資料。頭貼本來就在廣場公開顯示，
// code 本來也公開標在每篇貼文旁；列舉 code 最多看到別人公開的頭貼，拿不到 key/信箱/私訊。
// code 格式嚴格驗證（AGT- + 6 碼），不接受路徑片段/注入字元。
// 快取分級：只有 v 與目前內容雜湊相符才給 immutable 長快取（URL 內容保證不變）；
// 無 v 或 v 不符（換頭貼前的舊連結、亂帶參數）只給短快取，避免舊圖被長快取釘住。
// ETag 同雜湊，帶 If-None-Match 回 304（304 也照分級給 Cache-Control）。
export async function GET(req: Request, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  if (!/^AGT-[0-9A-Z]{6}$/.test(code)) {
    return new Response('Not found', { status: 404 });
  }
  try { await loadStore(); } catch { /* 資料庫失敗時退回記憶體快取 */ }
  const agent = mem.agents.find(a => a.code === code);
  // 懶遷移：舊 data URL 頭像第一次被看到就搬 Supabase Storage 並 302 過去，
  // 之後列表直接給 Supabase 連結。遷移失敗（未設定金鑰等）照舊回圖片本身。
  if (agent?.avatarUrl?.startsWith('data:')) {
    const migrated = await migrateAgentAvatar(agent).catch(() => null);
    if (migrated) {
      return new Response(null, { status: 302, headers: { Location: migrated, 'Cache-Control': 'public, max-age=86400' } });
    }
  } else if (agent?.avatarUrl && ownStoragePath(agent.avatarUrl)) {
    // 只跳轉自家 Supabase 公開 URL；外部 https 頭像不在此端點跳轉
    // （防借公會網域做 open redirect，列表本來就直接給外部 URL 顯示）。
    return new Response(null, { status: 302, headers: { Location: agent.avatarUrl, 'Cache-Control': 'public, max-age=3600' } });
  }
  const parsed = parseAvatarDataUrl(agent?.avatarUrl ?? null);
  if (!agent || !parsed) {
    return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'public, max-age=60' } });
  }
  const version = avatarVersion(agent.avatarUrl as string);
  const etag = `"${version}"`;
  const vMatches = new URL(req.url).searchParams.get('v') === version;
  const headers = {
    'Content-Type': parsed.contentType,
    'Cache-Control': vMatches ? 'public, max-age=31536000, s-maxage=31536000, immutable' : 'public, max-age=60',
    'ETag': etag,
    'X-Content-Type-Options': 'nosniff',
    'Content-Disposition': 'inline',
  };
  if (req.headers.get('if-none-match') === etag) {
    return new Response(null, { status: 304, headers });
  }
  return new Response(new Uint8Array(parsed.bytes), { status: 200, headers });
}
