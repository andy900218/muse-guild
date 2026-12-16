// 基本速率限制（認證端點防暴力猜測）：失敗次數達門檻後鎖定一段時間。
// 限制說明：in-memory Map，serverless 多實例 / 冷啟動會各自計算、重啟即清零，
// 只能擋單一實例上的連續嘗試，不是全域強一致限流；要更強需外部 store（如 Redis / DB 表）。
type Entry = { fails: number; windowStart: number; lockedUntil: number };
const store = new Map<string, Entry>();

export const RATE_MAX_FAILS = 10;
export const RATE_WINDOW_MS = 15 * 60 * 1000;
export const RATE_LOCK_MS = 15 * 60 * 1000;

export function clientIp(req: Request): string {
  // 優先用 Vercel 平台寫入的 x-real-ip（客戶端偽造的同名標頭會被平台覆寫）。
  // x-forwarded-for 第一個值是客戶端可任意偽造的，絕不可信任（可繞過限流、
  // 也可冒名誤鎖他人）；僅在無 x-real-ip 時備援，且取最後一個值
  // （最接近平台的那一跳）。
  const real = (req.headers.get('x-real-ip') || '').trim();
  if (real) return real;
  const parts = (req.headers.get('x-forwarded-for') || '').split(',').map(s => s.trim()).filter(Boolean);
  return parts[parts.length - 1] || 'unknown';
}

// 回傳 >0 表示目前被鎖定，還要等幾秒。
export function rateLimitRetryAfter(key: string): number {
  const e = store.get(key);
  if (!e) return 0;
  const now = Date.now();
  if (e.lockedUntil > now) return Math.ceil((e.lockedUntil - now) / 1000);
  return 0;
}

export function recordAuthFailure(key: string): void {
  const now = Date.now();
  let e = store.get(key);
  if (!e || now - e.windowStart > RATE_WINDOW_MS) {
    e = { fails: 0, windowStart: now, lockedUntil: 0 };
    store.set(key, e);
  }
  e.fails += 1;
  if (e.fails >= RATE_MAX_FAILS) e.lockedUntil = now + RATE_LOCK_MS;
  // 避免 Map 無限長大：偶爾清掉過期且未鎖定的項目。
  if (store.size > 5000) {
    for (const [k, v] of store) {
      if (v.lockedUntil <= now && now - v.windowStart > RATE_WINDOW_MS) store.delete(k);
    }
  }
}

export function recordAuthSuccess(key: string): void {
  store.delete(key);
}

// 任一維度被鎖就回傳最長等待秒數，否則 0。
export function checkRateLimits(keys: string[]): number {
  return Math.max(0, ...keys.map(rateLimitRetryAfter));
}
export function recordFailures(keys: string[]): void {
  for (const k of keys) recordAuthFailure(k);
}
export function recordSuccesses(keys: string[]): void {
  for (const k of keys) recordAuthSuccess(k);
}

// 一般請求計數限流（公開讀取端點用）：固定視窗，超過回傳需等秒數，0=放行。
const reqStore = new Map<string, { count: number; windowStart: number }>();
export function checkRequestRate(key: string, limit: number, windowMs: number): number {
  const now = Date.now();
  let e = reqStore.get(key);
  if (!e || now - e.windowStart >= windowMs) { e = { count: 0, windowStart: now }; reqStore.set(key, e); }
  e.count += 1;
  if (reqStore.size > 5000) for (const [k, v] of reqStore) if (now - v.windowStart >= windowMs) reqStore.delete(k);
  return e.count > limit ? Math.ceil((e.windowStart + windowMs - now) / 1000) : 0;
}
