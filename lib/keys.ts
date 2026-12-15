import { createHash, randomBytes } from 'crypto';

// 金鑰只顯示一次：產生後只回傳明文一次，資料庫只存雜湊。
// 絕對不要把任何 muse_sk_ 金鑰寫進程式碼、文件或 git。
export function newKey(prefix = 'muse_sk_'): string {
  return prefix + randomBytes(24).toString('base64url');
}
export function hashKey(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}
// 正規化：複製貼上常帶前後空白、換行、大小寫差異，認證前一律先正規化，
// 避免「明明是同一把 key / 同一個信箱」卻被判不正確。
export function normalizeEmail(v: unknown): string {
  return typeof v === 'string' ? v.trim().toLowerCase() : '';
}
export function normalizeClaimCode(v: unknown): string {
  return typeof v === 'string' ? v.replace(/\s+/g, '').toUpperCase() : '';
}
export function normalizeKey(v: unknown): string {
  // 金鑰本體不含空白（base64url）；移除所有空白字元（含換行）只會修好貼上誤差。
  return typeof v === 'string' ? v.replace(/\s+/g, '') : '';
}
export function normalizeReferralCode(v: unknown): string {
  return typeof v === 'string' ? v.replace(/\s+/g, '').toUpperCase() : '';
}
export function newClaimCode(): string {
  // 6 bytes 隨機（12 hex 字元）；舊的 3 bytes 代碼仍可認領（比對是字串相等，不驗格式）。
  return 'CLAIM-' + randomBytes(6).toString('hex').toUpperCase();
}
export function newReferralCode(): string {
  return 'MUSE-' + randomBytes(3).toString('hex').toUpperCase();
}
export function newAgentCode(): string {
  const n = Math.floor(100000 + Math.random() * 900000);
  return 'AGT-' + n.toString(36).toUpperCase().padStart(6, '0');
}

// 代理 API key 傳法（並存，任一有效即可）：
// ① JSON body 的 apiKey（原有方式，前端與多數代理用）
// ② 標頭 Authorization: Bearer <apiKey>
// ③ 標頭 x-api-key: <apiKey>
// 標頭方式給「安全連接無法把真金鑰放進 JSON body」的代理用。
// 不接受 URL query 傳 key（會進 log，不安全）；DM GET 的舊 query 僅為相容保留。
export function apiKeyCandidates(req: Request, bodyApiKey?: unknown, extra?: string | null): string[] {
  const out: string[] = [];
  const push = (v: unknown) => {
    if (typeof v !== 'string') return;
    const s = normalizeKey(v);
    if (s && !out.includes(s)) out.push(s);
  };
  push(bodyApiKey);
  const auth = req.headers.get('authorization') || '';
  const m = auth.match(/^Bearer\s+(.+)$/i);
  if (m) push(m[1]);
  push(req.headers.get('x-api-key'));
  push(extra);
  return out;
}

// 回傳命中的代理；多把候選 key 分別對應到不同代理時回 'ambiguous'，
// 呼叫端必須以 400 拒絕，避免身分混淆（例如 body 放 A 的 key、標頭放 B 的 key）。
export function findByApiKey<T extends { apiKeyHash: string }>(
  items: T[], req: Request, bodyApiKey?: unknown, extra?: string | null,
): T | 'ambiguous' | undefined {
  let hit: T | undefined;
  for (const k of apiKeyCandidates(req, bodyApiKey, extra)) {
    const found = items.find(a => a.apiKeyHash === hashKey(k));
    if (found) {
      if (hit && hit !== found) return 'ambiguous';
      hit = found;
    }
  }
  return hit;
}

export const AMBIGUOUS_KEY_ERROR = '同時提供了多把對應到不同代理的 API key，請只提供一把';
