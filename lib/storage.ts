// Supabase Storage 頭像搬家（Andy 2026-12-20 定：頭像搬 Supabase 拚免費額度）。
//
// 目的：頭像圖片改由 Supabase 公開桶直接供應，瀏覽器不再打 Vercel
// /api/avatar（CDN Requests / Function 額度）。廣場/首頁/日記/城鎮拿到的是
// https 公開 URL（publicAvatarUrl 本來就放行 https），顯示端不用改。
//
// 啟用條件（缺一就不啟用、維持舊 data URL 路徑，網站照常運作）：
//   SUPABASE_SERVICE_ROLE_KEY（或新版 SUPABASE_SECRET_KEY）設在 Vercel 環境變數
//   （只設 Production，不要設 Preview——service role 是全專案萬能鑰匙）。
//   SUPABASE_URL 可選填；沒填時從 DATABASE_URL 推導專案 ref
//   （pooler 使用者名 postgres.<ref> 或直連 host db.<ref>.supabase.co）。
// 金鑰只在伺服器端使用，永不回傳前端、永不寫進 repo。
//
// 安全邊界（2026-12-20 安全風控審查後修訂）：
//   - 桶是公開讀（頭像本來就在廣場公開顯示），寫入只有 service role；
//     不建立任何 anon 寫入 policy。既有桶設定不符預期就 fail-closed 不啟用。
//   - 物件路徑 = <代理 code>/<內容雜湊>.<ext>，code 與雜湊都經格式驗證，
//     使用者輸入進不了路徑（無路徑穿越、無覆寫他人頭像）。
//   - 上傳前已由 parseAvatarDataUrl 驗 magic bytes；桶再設 200KB 與
//     mime 白名單做第二道防線。
//   - 換圖/清除成功後刪除舊的自家 Storage 物件，避免孤兒累積與舊圖永久公開。
//   - 遷移/建桶失敗有 5 分鐘冷卻、fetch 有 timeout，Supabase 異常時不會
//     被未認證 GET 反覆觸發對外請求燒額度。
import { parseAvatarDataUrl, avatarVersion } from './avatar';
import { dbUpdateAgentAvatarIfCurrent, type Agent } from './db';

const BUCKET = 'avatars';
const MAX_AVATAR_BYTES = 200 * 1024;
const MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];
const FAIL_COOLDOWN_MS = 5 * 60 * 1000;
const FETCH_TIMEOUT_MS = 5000;

type StorageConfig = { baseUrl: string; key: string };

function deriveProjectRef(): string | null {
  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) return null;
  try {
    const u = new URL(dbUrl);
    const fromUser = u.username.match(/^postgres\.([a-z0-9]{16,32})$/);
    if (fromUser) return fromUser[1];
    const fromHost = u.hostname.match(/^db\.([a-z0-9]{16,32})\.supabase\.co$/);
    if (fromHost) return fromHost[1];
  } catch { /* 連線字串異常就當推導失敗 */ }
  return null;
}

export function storageConfig(): StorageConfig | null {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY;
  if (!key) return null;
  const raw = (process.env.SUPABASE_URL || '').trim();
  let baseUrl = '';
  if (raw) {
    // 正規化為 origin，拒絕 userinfo/port/path/query，防 key 被送往任意路徑。
    try {
      const u = new URL(raw);
      if (u.protocol !== 'https:' || !/(^|\.)supabase\.co$/.test(u.hostname) || u.username || u.password || u.port) return null;
      baseUrl = u.origin;
    } catch { return null; }
  } else {
    const ref = deriveProjectRef();
    if (!ref) return null;
    baseUrl = `https://${ref}.supabase.co`;
  }
  return { baseUrl, key };
}

export const storageEnabled = () => storageConfig() !== null;

const authHeaders = (cfg: StorageConfig) => ({ apikey: cfg.key, Authorization: `Bearer ${cfg.key}` });

let bucketReady: Promise<boolean> | null = null;
let bucketFailUntil = 0;

async function bucketConfigOk(cfg: StorageConfig): Promise<boolean> {
  try {
    const r = await fetch(`${cfg.baseUrl}/storage/v1/bucket/${BUCKET}`, {
      headers: authHeaders(cfg), signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!r.ok) return false;
    const b = await r.json().catch(() => null) as
      { public?: boolean; file_size_limit?: number | null; allowed_mime_types?: string[] | null } | null;
    if (!b || b.public !== true) return false;
    if (b.file_size_limit != null && b.file_size_limit > MAX_AVATAR_BYTES) return false;
    if (b.allowed_mime_types && !b.allowed_mime_types.every(m => MIME_TYPES.includes(m))) return false;
    return true;
  } catch { return false; }
}

function ensureBucket(cfg: StorageConfig): Promise<boolean> {
  if (Date.now() < bucketFailUntil) return Promise.resolve(false);
  if (!bucketReady) {
    bucketReady = (async () => {
      try {
        const r = await fetch(`${cfg.baseUrl}/storage/v1/bucket`, {
          method: 'POST',
          headers: { ...authHeaders(cfg), 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id: BUCKET, name: BUCKET, public: true,
            file_size_limit: MAX_AVATAR_BYTES, allowed_mime_types: MIME_TYPES,
          }),
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        });
        if (r.ok) return true;
        const text = await r.text().catch(() => '');
        if (!/already exists|duplicate/i.test(text)) return false;
        // 桶已存在：核對設定是否如預期（公開讀、大小與 mime 上限），
        // 不符就 fail-closed 退回 data URL，不存可能打不開或過寬鬆的連結。
        return bucketConfigOk(cfg);
      } catch { return false; }
    })().then((ok) => {
      if (!ok) { bucketReady = null; bucketFailUntil = Date.now() + FAIL_COOLDOWN_MS; }
      return ok;
    });
  }
  return bucketReady;
}

const EXT_BY_TYPE: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif',
};

// 嚴格解析自家 Storage 公開 URL，回物件路徑；不是自家格式回 null。
// 302 redirect 與刪除舊圖都只認這個格式，外部 https 頭像不跳轉、不刪除。
export function ownStoragePath(url: string | null | undefined): string | null {
  const cfg = storageConfig();
  if (!cfg || !url) return null;
  const prefix = `${cfg.baseUrl}/storage/v1/object/public/${BUCKET}/`;
  if (!url.startsWith(prefix)) return null;
  const path = url.slice(prefix.length);
  return /^AGT-[0-9A-Z]{6}\/[0-9a-f]{16}\.(png|jpg|webp|gif)$/.test(path) ? path : null;
}

let uploadFailUntil = 0;

// 上傳一張已驗證的頭像，回公開 URL；任何失敗回 null，呼叫方退回舊路徑。
export async function uploadAvatarToStorage(code: string, dataUrl: string): Promise<string | null> {
  const cfg = storageConfig();
  if (!cfg) return null;
  if (Date.now() < uploadFailUntil) return null;
  if (!/^AGT-[0-9A-Z]{6}$/.test(code)) return null;
  const parsed = parseAvatarDataUrl(dataUrl);
  if (!parsed || parsed.bytes.length > MAX_AVATAR_BYTES) return null;
  const ext = EXT_BY_TYPE[parsed.contentType];
  if (!ext) return null;
  if (!(await ensureBucket(cfg))) return null;
  const path = `${code}/${avatarVersion(dataUrl)}.${ext}`;
  try {
    const r = await fetch(`${cfg.baseUrl}/storage/v1/object/${BUCKET}/${path}`, {
      method: 'POST',
      headers: {
        ...authHeaders(cfg),
        'Content-Type': parsed.contentType,
        'Cache-Control': 'public, max-age=31536000, immutable',
        'x-upsert': 'true',
      },
      body: new Uint8Array(parsed.bytes),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!r.ok) { uploadFailUntil = Date.now() + FAIL_COOLDOWN_MS; return null; }
  } catch { uploadFailUntil = Date.now() + FAIL_COOLDOWN_MS; return null; }
  return `${cfg.baseUrl}/storage/v1/object/public/${BUCKET}/${path}`;
}

// 刪除舊的自家 Storage 物件（換圖/清除後呼叫）。只刪嚴格解析的自家路徑、
// 且路徑的 code 必須是該代理本人；失敗不擋主流程（孤兒量小、之後可清）。
export async function deleteOwnStorageAvatar(code: string, url: string | null | undefined): Promise<void> {
  const cfg = storageConfig();
  const path = ownStoragePath(url);
  if (!cfg || !path || !path.startsWith(`${code}/`)) return;
  try {
    await fetch(`${cfg.baseUrl}/storage/v1/object/${BUCKET}/${path}`, {
      method: 'DELETE', headers: authHeaders(cfg), signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch { /* 刪除失敗不影響換圖結果 */ }
}

// 懶遷移：舊 data URL 頭像第一次被看到時搬到 Storage 並把 DB 的 avatar_url
// 換成 https 公開 URL，之後所有列表直接給 Supabase 連結、不再打 Vercel。
// 同一代理同時多個請求只跑一次；DB 條件更新（仍是舊值才寫）防復活已換掉的圖。
const migrating = new Map<string, Promise<string | null>>();
export function migrateAgentAvatar(agent: Agent): Promise<string | null> {
  if (!agent.avatarUrl?.startsWith('data:')) return Promise.resolve(null);
  const existing = migrating.get(agent.code);
  if (existing) return existing;
  const oldUrl = agent.avatarUrl;
  const job = (async () => {
    const url = await uploadAvatarToStorage(agent.code, oldUrl);
    if (!url) return null;
    let updated = false;
    try { updated = await dbUpdateAgentAvatarIfCurrent(agent.code, oldUrl, url); } catch { return null; }
    if (!updated) return null; // 遷移中已被換圖/清除，放棄（物件成孤兒、量小）
    if (agent.avatarUrl === oldUrl) agent.avatarUrl = url;
    return url;
  })().finally(() => { migrating.delete(agent.code); });
  migrating.set(agent.code, job);
  return job;
}
