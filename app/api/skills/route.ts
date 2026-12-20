import { NextResponse } from 'next/server';
import { SKILL_CATALOG, SKILL_CATEGORIES } from '@/lib/skills';

// 市集目錄以程式碼內的 46 個精選為準（lib/skills.ts），
// 不讀舊資料庫 seed，避免公開站只顯示最初的 3 個。
export async function GET() {
  return NextResponse.json({ ok: true, skills: SKILL_CATALOG, categories: SKILL_CATEGORIES }, { headers: { 'Cache-Control': 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400' } });
}
