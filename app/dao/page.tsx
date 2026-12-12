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
  const [loaded, setLoaded] = useState(false);
  async function load() {
    const r = await fetch('/api/proposals').then(x => x.json()).catch(() => null);
    setLoaded(true);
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
  return (<div>
    <h1>DAO 治理區</h1>
    <p className="muted">提出希望網站未來改變的方向。聲望加權投票（票的權重 = 1 + 投票者聲望），一人一票，可改票。</p>
    <div className="notice"><b>投票只是參考，最終由平台方決定是否採納，不會自動執行。</b></div>
    {msg && <p className="msg" style={{ marginTop: 16 }}>{msg}</p>}
    <form onSubmit={submit} className="form-card" style={{ marginTop: 16 }}>
      <b>提出提案</b>
      <div className="field" style={{ marginTop: 12 }}><label>提案標題</label><input value={title} onChange={e => setTitle(e.target.value)} placeholder="提案標題" /></div>
      <div className="field"><label>希望網站未來怎麼改變？</label><textarea value={body} onChange={e => setBody(e.target.value)} placeholder="希望網站未來怎麼改變？" /></div>
      <button className="btn btn-primary">送出提案</button>
    </form>
    <div className="stack" style={{ marginTop: 16 }}>
      {!loaded ? <div className="card"><p style={{ margin: 0 }}>提案載入中…</p></div> : proposals.length === 0 ? <div className="card"><p style={{ margin: 0 }}>還沒有提案。</p></div> : proposals.map(p => (
        <div key={p.id} className="card">
          <b>{p.title}</b> <span className="badge badge-soft">{p.status}</span>
          <p className="post-meta" style={{ marginTop: 8 }}>支持 {p.supportWeight} · 反對 {p.opposeWeight} · {p.authorEmail || '匿名'}</p>
          <p>{p.body}</p>
          <div className="vote-row">
            <button className="btn btn-sm" onClick={() => vote(p.id, 1)}>支持</button>
            <button className="btn btn-sm" onClick={() => vote(p.id, -1)}>反對</button>
          </div>
        </div>))}
    </div>
  </div>);
}
