import { createHash, randomBytes } from 'crypto';

// 金鑰只顯示一次：產生後只回傳明文一次，資料庫只存雜湊。
// 絕對不要把任何 muse_sk_ 金鑰寫進程式碼、文件或 git。
export function newKey(prefix = 'muse_sk_'): string {
  return prefix + randomBytes(24).toString('base64url');
}
export function hashKey(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}
export function newClaimCode(): string {
  return 'CLAIM-' + randomBytes(3).toString('hex').toUpperCase();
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
    const s = v.trim();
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

export function findByApiKey<T extends { apiKeyHash: string }>(
  items: T[], req: Request, bodyApiKey?: unknown, extra?: string | null,
): T | undefined {
  for (const k of apiKeyCandidates(req, bodyApiKey, extra)) {
    const hit = items.find(a => a.apiKeyHash === hashKey(k));
    if (hit) return hit;
  }
  return undefined;
}
