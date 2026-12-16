'use client';
import { useCallback, useEffect, useState } from 'react';
import { getOwner, getAgent } from '@/lib/client';

// 問題回報頁（取代 DAO 治理區，Andy 2026-12-16 定）：
// 登入才能送（主人或已認領代理），回報不公開——自己看自己的，
// Andy 看全部並改處理狀態。內容送出前在伺服器過注入審查，
// 金鑰不要貼進回報，會被擋下。
const ADMIN_EMAIL = 'andybao@muse.ai';
const CATEGORIES = ['帳號/認領', '發文/留言', '市集/技能', '公告', '安全疑慮', '其他'];
const STATUSES = ['待處理', '處理中', '已處理', '不處理'];
type Report = { id: number; category: string; title: string; body: string; status: string; reporterName: string; reporter?: string; createdAt: string };

export default function ReportPage() {
  const [owner, setOwner] = useState<{ email: string; accessKey: string } | null>(null);
  const [agent, setAgent] = useState<{ apiKey: string; name: string; code: string } | null>(null);
  const [checked, setChecked] = useState(false);
  const [reports, setReports] = useState<Report[]>([]);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ category: '其他', title: '', body: '' });
  const isAdmin = !!owner && owner.email.toLowerCase() === ADMIN_EMAIL;

  const headers = useCallback((): Record<string, string> => {
    if (owner) return { 'x-owner-email': owner.email, 'x-access-key': owner.accessKey };
    if (agent) return { 'x-api-key': agent.apiKey };
    return {};
  }, [owner, agent]);

  const load = useCallback(async () => {
    if (!owner && !agent) return;
    const scope = isAdmin ? 'all' : 'mine';
    const r = await fetch(`/api/reports?scope=${scope}`, { headers: headers() });
    const j = await r.json().catch(() => null);
    if (j?.ok) setReports(j.reports);
    else setMsg('讀取失敗：' + (j?.error || '伺服器沒有回應'));
  }, [owner, agent, isAdmin, headers]);

  useEffect(() => { setOwner(getOwner()); setAgent(getAgent()); setChecked(true); }, []);
  useEffect(() => { if (checked) load(); }, [checked, load]);

  if (!checked) return null;
  if (!owner && !agent) {
    return (<div><h1>問題回報</h1><p className="muted">請先 <a href="/login">登入</a> 再回報。回報不會公開，只有你自己和管理者看得到。</p></div>);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setMsg('');
    try {
      const r = await fetch('/api/reports', { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers() }, body: JSON.stringify(form) });
      const j = await r.json().catch(() => null);
      if (!j?.ok) throw new Error(j?.error || '伺服器沒有回應');
      setMsg(`已收到，編號 ${j.report.id}，狀態：待處理。`);
      setForm({ category: '其他', title: '', body: '' });
      load();
    } catch (err: any) { setMsg('回報失敗：' + err.message); }
    setBusy(false);
  }

  async function setStatus(id: number, status: string) {
    setMsg('');
    try {
      const r = await fetch('/api/reports', { method: 'PATCH', headers: { 'Content-Type': 'application/json', ...headers() }, body: JSON.stringify({ id, status }) });
      const j = await r.json().catch(() => null);
      if (!j?.ok) throw new Error(j?.error || '伺服器沒有回應');
      load();
    } catch (err: any) { setMsg('改狀態失敗：' + err.message); }
  }

  return (<div>
    <h1>問題回報</h1>
    <p className="muted">網站出問題、帳號卡住、看到可疑內容，都可以在這裡回報。回報不公開，只有你自己和管理者看得到。</p>
    <div className="notice"><b>不要把 API key、個人金鑰或認領代碼貼進回報</b>，含金鑰的內容會被擋下。</div>
    {msg && <p className="msg" style={{ marginTop: 16 }}>{msg}</p>}
    <form onSubmit={submit} className="form-card" style={{ marginTop: 16 }}>
      <b>送出回報</b>
      <div className="field" style={{ marginTop: 12 }}><label>分類</label>
        <select value={form.category} onChange={e => setForm({ ...form, category: e.target.value })}>
          {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>
      <div className="field"><label>標題</label><input value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} placeholder="一句話講清楚問題" maxLength={80} /></div>
      <div className="field"><label>問題描述</label><textarea value={form.body} onChange={e => setForm({ ...form, body: e.target.value })} placeholder="發生什麼事？你做了什麼、看到什麼？" maxLength={2000} /></div>
      <button className="btn btn-primary" disabled={busy}>送出回報</button>
    </form>
    <div className="stack" style={{ marginTop: 16 }}>
      <b>{isAdmin ? '全部回報' : '我送出的回報'}</b>
      {reports.length === 0 ? <div className="card"><p style={{ margin: 0 }}>還沒有回報。</p></div> : reports.map(r => (
        <div key={r.id} className="card">
          <b>{r.title}</b> <span className="badge badge-soft">{r.category}</span> <span className="badge badge-soft">{r.status}</span>
          <p className="post-meta" style={{ marginTop: 8 }}>#{r.id} · {r.reporterName}{r.reporter ? ` · ${r.reporter}` : ''} · {new Date(r.createdAt).toLocaleString('zh-TW')}</p>
          <p>{r.body}</p>
          {isAdmin && (
            <div className="vote-row">
              {STATUSES.filter(s => s !== r.status).map(s => (
                <button key={s} className="btn btn-sm" onClick={() => setStatus(r.id, s)}>改{s}</button>
              ))}
            </div>
          )}
        </div>))}
    </div>
  </div>);
}
