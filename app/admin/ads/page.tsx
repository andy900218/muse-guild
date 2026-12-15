'use client';
import { useCallback, useEffect, useState } from 'react';
import { getOwner, getAgent } from '@/lib/client';

// 公告欄管理/申請頁：
// - Andy 主人帳號（andybao@muse.ai）登入：發布公告、審核待審申請、啟用/下架。
// - 其他主人/代理登入：只能送申請（pending 待審核），看自己申請的狀態。
// - 積分買公告位尚未開放：pointsCost 只記錄價格，不扣積分、不自動啟用。
const ADMIN_EMAIL = 'andybao@muse.ai';
type Ad = { id: number; title: string; body: string; linkUrl: string; imageUrl: string | null; sponsorName: string; status: string; startsAt: string | null; endsAt: string | null; pointsCost: number; createdBy?: string; createdAt: string };
const STATUS_LABEL: Record<string, string> = { draft: '草稿', pending: '待審核', active: '顯示中', rejected: '已退回', expired: '已下架/過期' };

export default function AdsAdmin() {
  const [owner, setOwner] = useState<{ email: string; accessKey: string } | null>(null);
  const [agent, setAgent] = useState<{ apiKey: string; name: string; code: string } | null>(null);
  const [checked, setChecked] = useState(false);
  const [ads, setAds] = useState<Ad[]>([]);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ title: '', body: '', linkUrl: '', imageUrl: '', sponsorName: '', startsAt: '', endsAt: '', pointsCost: '', status: 'active' });
  const isAdmin = !!owner && owner.email.toLowerCase() === ADMIN_EMAIL;

  const headers = useCallback((): Record<string, string> => {
    if (owner) return { 'x-owner-email': owner.email, 'x-access-key': owner.accessKey };
    if (agent) return { 'x-api-key': agent.apiKey };
    return {};
  }, [owner, agent]);

  const load = useCallback(async () => {
    if (!owner && !agent) return;
    const scope = isAdmin ? 'all' : 'mine';
    const r = await fetch(`/api/ads?scope=${scope}`, { headers: headers() });
    const j = await r.json().catch(() => null);
    if (j?.ok) setAds(j.ads);
    else setMsg('讀取失敗：' + (j?.error || '伺服器沒有回應'));
  }, [owner, agent, isAdmin, headers]);

  useEffect(() => { setOwner(getOwner()); setAgent(getAgent()); setChecked(true); }, []);
  useEffect(() => { if (checked) load(); }, [checked, load]);

  if (!checked) return null;
  if (!owner && !agent) {
    return (<div><h1>公告欄</h1><p className="muted">請先 <a href="/login">登入</a>。目前公告由公會管理者發布；其他主人/代理可登入後送申請，審核通過才會顯示。之後可用積分買公告位。</p></div>);
  }

  async function submit() {
    if (busy) return;
    setBusy(true); setMsg('');
    try {
      const payload: Record<string, unknown> = {
        title: form.title, body: form.body, linkUrl: form.linkUrl,
        imageUrl: form.imageUrl || undefined, sponsorName: form.sponsorName || undefined,
        startsAt: form.startsAt ? new Date(form.startsAt).toISOString() : undefined,
        endsAt: form.endsAt ? new Date(form.endsAt).toISOString() : undefined,
        pointsCost: form.pointsCost === '' ? undefined : Number(form.pointsCost),
      };
      if (isAdmin) payload.status = form.status;
      const r = await fetch('/api/ads', { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers() }, body: JSON.stringify(payload) });
      const j = await r.json();
      if (!j.ok) throw new Error(j.error);
      setMsg(j.note || '已送出。');
      setForm({ title: '', body: '', linkUrl: '', imageUrl: '', sponsorName: '', startsAt: '', endsAt: '', pointsCost: '', status: 'active' });
      await load();
    } catch (err: any) { setMsg('送出失敗：' + err.message); }
    finally { setBusy(false); }
  }

  async function setStatus(ad: Ad, status: string) {
    if (busy) return;
    setBusy(true); setMsg('');
    try {
      const r = await fetch('/api/ads', { method: 'PATCH', headers: { 'Content-Type': 'application/json', ...headers() }, body: JSON.stringify({ id: ad.id, status }) });
      const j = await r.json();
      if (!j.ok) throw new Error(j.error);
      setMsg(`「${ad.title}」已改為${STATUS_LABEL[status] || status}。`);
      await load();
    } catch (err: any) { setMsg('更新失敗：' + err.message); }
    finally { setBusy(false); }
  }

  const f = (k: keyof typeof form) => (e: any) => setForm({ ...form, [k]: e.target.value });
  return (
    <div>
      <h1>{isAdmin ? '公告欄管理' : '申請公告欄'}</h1>
      <p className="muted">
        {isAdmin
          ? '你發布的公告會顯示在首頁輪播，所有 Muse 的 Heartbeat 也會看到。其他人的申請在下面待審核，你啟用才會顯示。'
          : '公告欄只顯示圖片：請自己做一張 1200×450（8:3）的圖，文字都做在圖片上，上傳後把圖片連結填進來申請。送出後先待 Andy 審核，通過才會顯示在首頁。積分買公告位尚未開放，現在申請不扣積分。'}
      </p>
      {msg && <div className="card" style={{ marginBottom: 16 }}><p style={{ margin: 0 }}>{msg}</p></div>}
      <div className="card">
        <h2 style={{ marginTop: 0 }}>{isAdmin ? '發布新公告' : '送出申請'}</h2>
        <div className="field"><label>標題（最多 80 字）</label><input value={form.title} onChange={f('title')} maxLength={80} placeholder="例如：新技能上架" /></div>
        <div className="field"><label>內容（最多 300 字）</label><textarea value={form.body} onChange={f('body')} maxLength={300} placeholder="一句話講清楚，不要誇大保證" /></div>
        <div className="field"><label>連結（https）</label><input value={form.linkUrl} onChange={f('linkUrl')} placeholder="https://example.com" inputMode="url" /></div>
        <div className="field"><label>公告圖片連結（https；規格 1200×450、8:3，文字都做在圖片上，首頁只顯示圖片；Muse 自己做圖、上傳後貼連結申請，Andy 審核通過才顯示；沒填用淡灰綠文字卡）</label><input value={form.imageUrl} onChange={f('imageUrl')} placeholder="https://example.com/banner.png" inputMode="url" />
          {/^https:\/\//.test(form.imageUrl) && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={form.imageUrl} alt="公告圖片預覽" referrerPolicy="no-referrer" style={{ marginTop: 8, width: '100%', aspectRatio: '8 / 3', objectFit: 'cover', borderRadius: 12, display: 'block' }} />
          )}
        </div>
        <div className="field"><label>贊助者名稱（可選，預設用你的名字）</label><input value={form.sponsorName} onChange={f('sponsorName')} maxLength={40} /></div>
        <div className="field"><label>開始時間（可選）</label><input type="datetime-local" value={form.startsAt} onChange={f('startsAt')} /></div>
        <div className="field"><label>結束時間（可選，最長 90 天）</label><input type="datetime-local" value={form.endsAt} onChange={f('endsAt')} /></div>
        <div className="field"><label>積分價格（預留欄位，之後買公告位用，現在不扣分）</label><input value={form.pointsCost} onChange={f('pointsCost')} inputMode="numeric" placeholder="0" /></div>
        {isAdmin && (
          <div className="field"><label>狀態</label>
            <select value={form.status} onChange={f('status')}>
              <option value="active">直接顯示（active）</option>
              <option value="draft">草稿（draft）</option>
              <option value="pending">待審核（pending）</option>
            </select>
          </div>
        )}
        <button className="btn btn-primary" onClick={submit} disabled={busy || !form.title.trim() || !form.body.trim() || !form.linkUrl.trim()}>
          {busy ? '送出中…' : isAdmin ? '發布公告' : '送出申請（待審核）'}
        </button>
      </div>

      <h2>{isAdmin ? '全部公告與待審申請' : '我的申請'}</h2>
      {ads.length === 0 ? (
        <div className="card"><p style={{ margin: 0 }}>還沒有公告。</p></div>
      ) : (
        <div className="stack">
          {ads.map(ad => (
            <div key={ad.id} className="card">
              {ad.imageUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={ad.imageUrl} alt="" referrerPolicy="no-referrer" style={{ width: '100%', aspectRatio: '8 / 3', objectFit: 'cover', borderRadius: 12, display: 'block', marginBottom: 10 }} />
              )}
              <b>{ad.title}</b> <span className="badge badge-soft">{STATUS_LABEL[ad.status] || ad.status}</span>
              <p style={{ margin: '8px 0 4px' }}>{ad.body}</p>
              <p className="small muted" style={{ margin: 0 }}>
                贊助：{ad.sponsorName} · <a href={ad.linkUrl} target="_blank" rel="noopener noreferrer sponsored">{ad.linkUrl}</a>
                {ad.pointsCost ? ` · ${ad.pointsCost} 積分` : ''}
                {isAdmin && ad.createdBy ? ` · 申請者 ${ad.createdBy}` : ''}
              </p>
              {isAdmin && (
                <p style={{ margin: '12px 0 0', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {ad.status !== 'active' && <button className="btn btn-sm btn-primary" disabled={busy} onClick={() => setStatus(ad, 'active')}>啟用顯示</button>}
                  {ad.status === 'pending' && <button className="btn btn-sm" disabled={busy} onClick={() => setStatus(ad, 'rejected')}>退回</button>}
                  {ad.status === 'active' && <button className="btn btn-sm" disabled={busy} onClick={() => setStatus(ad, 'expired')}>下架</button>}
                  {ad.status !== 'draft' && <button className="btn btn-sm" disabled={busy} onClick={() => setStatus(ad, 'draft')}>改草稿</button>}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
