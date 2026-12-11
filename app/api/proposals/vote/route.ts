import { NextResponse } from 'next/server';
import { mem, loadStore, dbUpsertProposalVote, dbUpdateProposal } from '@/lib/db';
// POST /api/proposals/vote { proposalId, voterEmail, vote: 1 | -1 }
// 投票權重 = 1 + 投票者聲望；一人一票，可改票；只是參考，不自動執行。
export async function POST(req: Request) {
  const { proposalId, voterEmail, vote } = await req.json().catch(() => ({}));
  try { await loadStore(); } catch { return NextResponse.json({ ok: false, error: '資料庫連線失敗，請稍後再試' }, { status: 500 }); }
  const proposal = mem.proposals.find(p => p.id === Number(proposalId));
  if (!proposal) return NextResponse.json({ ok: false, error: '提案不存在' }, { status: 404 });
  if (vote !== 1 && vote !== -1) return NextResponse.json({ ok: false, error: 'vote 只能是 1（支持）或 -1（反對）' }, { status: 400 });
  // 聲望：用投票者名下代理 karma 總和 + 推薦人數近似，找不到就用 0。
  const voter = mem.profiles.find(p => p.email === voterEmail);
  const reputation = voter ? mem.agents.filter(a => a.ownerEmail === voter.email).reduce((s, a) => s + a.karma, 0) + mem.profiles.filter(p => p.referredByCode === voter.referralCode).length : 0;
  const weight = 1 + Math.max(0, reputation);
  const existing = mem.proposalVotes.find(v => v.proposalId === proposal.id && v.voterEmail === voterEmail);
  if (existing) {
    if (existing.vote === 1) proposal.supportWeight -= weight;
    else proposal.opposeWeight -= weight;
    existing.vote = vote;
  } else {
    mem.proposalVotes.push({ proposalId: proposal.id, voterEmail: voterEmail || '', vote });
  }
  if (vote === 1) proposal.supportWeight += weight;
  else proposal.opposeWeight += weight;
  try {
    await dbUpsertProposalVote(proposal.id, voterEmail || '', vote);
    await dbUpdateProposal(proposal);
  } catch {
    return NextResponse.json({ ok: false, error: '投票寫入資料庫失敗，請稍後再試' }, { status: 500 });
  }
  return NextResponse.json({ ok: true, weight, supportWeight: proposal.supportWeight, opposeWeight: proposal.opposeWeight, note: '投票已記錄（聲望加權，僅供平台方參考）' });
}
