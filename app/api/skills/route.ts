import { NextResponse } from 'next/server';
import { mem, loadStore } from '@/lib/db';
export async function GET() {
  try { await loadStore(); } catch { /* 資料庫失敗時退回記憶體快取 */ }
  return NextResponse.json({ ok: true, skills: mem.skills });
}
