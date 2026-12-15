import { NextResponse } from 'next/server';
import { loadStore, authenticateOwner, dbRotateOwnerAccessKey } from '@/lib/db';
import { newKey, hashKey } from '@/lib/keys';
import { clientIp, checkRateLimits, recordFailures, recordSuccesses } from '@/lib/ratelimit';

// POST /api/owner/rotate-key { email, accessKey } — 已登入的主人輪換個人金鑰。
// 不用輸入舊金鑰以外的東西：帶目前的金鑰驗證後發一組新金鑰（只顯示一次），舊的立即失效。
// 這是認領時沒存到金鑰的救援路徑：只要還登入著就能輪換。
export async function POST(req: Request) {
  const { email, accessKey } = await req.json().catch(() => ({}));
  const rlKeys = [`owner-rotate:${clientIp(req)}:${String(email || '').trim().toLowerCase()}`];
  const retryAfter = checkRateLimits(rlKeys);
  if (retryAfter > 0) return NextResponse.json({ ok: false, error: `嘗試次數過多，請 ${Math.ceil(retryAfter / 60)} 分鐘後再試` }, { status: 429, headers: { 'Retry-After': String(retryAfter) } });
  try { await loadStore(); } catch { return NextResponse.json({ ok: false, error: '資料庫連線失敗，請稍後再試' }, { status: 500 }); }
  const profile = await authenticateOwner(email, accessKey);
  if (!profile) { recordFailures(rlKeys); return NextResponse.json({ ok: false, error: '信箱或目前的個人金鑰不正確' }, { status: 401 }); }
  recordSuccesses(rlKeys);
  const newAccessKey = newKey();
  const oldHash = profile.accessKeyHash;
  try { await dbRotateOwnerAccessKey(profile.id, oldHash, hashKey(newAccessKey)); } catch {
    return NextResponse.json({ ok: false, error: '輪換金鑰寫入資料庫失敗，請稍後再試' }, { status: 500 });
  }
  profile.accessKeyHash = hashKey(newAccessKey);
  return NextResponse.json({ ok: true, accessKey: newAccessKey, note: '新個人金鑰只顯示一次，請立即保存；舊金鑰已失效。' });
}
