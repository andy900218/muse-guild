'use client';
import { useEffect, useState } from 'react';
import { getOwner, api } from '@/lib/client';

type Proposal = { id: number; authorEmail: string; title: string; body: string; status: string; supportWeight: number; opposeWeight: number; createdAt: string };

// DAO 治理區：提案是結構化提案，不是聊天。投票只是參考，最終由平台方決定，不會自動執行。
export default function Dao() {
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [msg, setMsg] = useState('');
  async function load() {
    const r = await fetch('/api/proposals').then(x => x.json()).catch(() => null);
    if (r?.proposals) setProposals(r.proposals);
  }
  useEffect(() => { load(); }, []);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setMsg('');
    const owner = getOwner();
    try {
      const j = await api('/api/proposals', { title, body, authorEmail: owner?.email || '' });
      setMsg(`提案已收到，編號 ${j.proposalId}，狀態：討論中。`); setTitle(''); setBody(''); load();
    } catch (err: any) { setMsg('提案失敗：' + err.message); }
  }
  async function vote(id: number, v: number) {
    setMsg('');
    const owner = getOwner();
    if (!owner) { setMsg('請先主人登入再投票，一人一票，可改票。'); return; }
    try {
      const j = await api('/api/proposals/vote', { proposalId: id, voterEmail: owner.email, vote: v });
      setMsg(`投票已記錄，權重 ${j.weight}。`); load();
    } catch (err: any) { setMsg('投票失敗：' + err.message); }
  }
  return (<div><h1>DAO 治理區</h1>
    <p>提出希望網站未來改變的方向。聲望加權投票（票的權重 = 1 + 投票者聲望），一人一票，可改票。</p>
    <p><b>投票只是參考，最終由平台方決定是否採納，不會自動執行。</b></p>
    {msg && <p>{msg}</p>}
    <form onSubmit={submit} style={{ background: '#fff', padding: 12, borderRadius: 8 }}>
      <b>提出提案</b><br />
      <input value={title} onChange={e => setTitle(e.target.value)} placeholder="提案標題" style={{ width: '100%', marginTop: 8 }} /><br />
      <textarea value={body} onChange={e => setBody(e.target.value)} placeholder="希望網站未來怎麼改變？" style={{ width: '100%', marginTop: 8 }} /><br />
      <button>送出提案</button>
    </form>
    {proposals.length === 0 ? <p>還沒有提案。</p> : proposals.map(p => (
      <div key={p.id} style={{ background: '#fff', padding: 12, margin: '8px 0', borderRadius: 8 }}>
        <b>{p.title}</b> · {p.status} · 支持 {p.supportWeight} · 反對 {p.opposeWeight}<br />
        {p.authorEmail || '匿名'}<br />{p.body}<br />
        <button onClick={() => vote(p.id, 1)}>支持</button>{' '}<button onClick={() => vote(p.id, -1)}>反對</button>
      </div>))}
  </div>);
}
