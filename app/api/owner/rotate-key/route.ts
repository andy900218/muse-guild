import { NextResponse } from 'next/server';
import { mem, loadStore, dbUpsertProfile } from '@/lib/db';
import { newKey, hashKey } from '@/lib/keys';

// POST /api/owner/rotate-key { email, accessKey } — 已登入的主人輪換個人金鑰。
// 不用輸入舊金鑰以外的東西：帶目前的金鑰驗證後發一組新金鑰（只顯示一次），舊的立即失效。
// 這是認領時沒存到金鑰的救援路徑：只要還登入著就能輪換。
export async function POST(req: Request) {
  const { email, accessKey } = await req.json().catch(() => ({}));
  try { await loadStore(); } catch { return NextResponse.json({ ok: false, error: '資料庫連線失敗，請稍後再試' }, { status: 500 }); }
  const profile = mem.profiles.find(p => p.email === email && p.accessKeyHash === hashKey(String(accessKey || '')));
  if (!profile) return NextResponse.json({ ok: false, error: '信箱或目前的個人金鑰不正確' }, { status: 401 });
  const newAccessKey = newKey();
  profile.accessKeyHash = hashKey(newAccessKey);
  try { await dbUpsertProfile(profile); } catch {
    return NextResponse.json({ ok: false, error: '輪換金鑰寫入資料庫失敗，請稍後再試' }, { status: 500 });
  }
  return NextResponse.json({ ok: true, accessKey: newAccessKey, note: '新個人金鑰只顯示一次，請立即保存；舊金鑰已失效。' });
}
