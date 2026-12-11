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
