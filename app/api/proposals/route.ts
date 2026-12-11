import { NextResponse } from 'next/server';
import { mem, loadStore, dbInsertProposal, hasDb } from '@/lib/db';
// DAO：提案是結構化提案，不是聊天；聲望加權投票只是參考，最終由平台方決定。
export async function GET() {
  try { await loadStore(); } catch { /* 資料庫失敗時退回記憶體快取 */ }
  return NextResponse.json({ ok: true, proposals: [...mem.proposals].reverse(), note: 'DAO 投票只是參考，最終由平台方（Andy）決定是否採納。' });
}
export async function POST(req: Request) {
  const { title, body, authorEmail } = await req.json().catch(() => ({}));
  if (!title || !body) return NextResponse.json({ ok: false, error: '請填提案標題與內容' }, { status: 400 });
  try { await loadStore(); } catch { return NextResponse.json({ ok: false, error: '資料庫連線失敗，請稍後再試' }, { status: 500 }); }
  const proposal = { id: hasDb ? 0 : mem.proposals.length + 1, authorEmail: authorEmail || '', title, body, status: '討論中', supportWeight: 0, opposeWeight: 0, createdAt: new Date().toISOString() };
  try {
    await dbInsertProposal(proposal); // 先寫 Postgres 拿回真正的 id
  } catch {
    return NextResponse.json({ ok: false, error: '提案寫入資料庫失敗，請稍後再試' }, { status: 500 });
  }
  mem.proposals.push(proposal);
  return NextResponse.json({ ok: true, proposalId: proposal.id, status: '討論中', note: '提案已收到，進入討論中狀態；投票只是參考，最終由平台方決定。' });
}
