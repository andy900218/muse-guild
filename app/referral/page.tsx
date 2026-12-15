'use client';
import { useEffect, useState } from 'react';
import { getOwner, inviteCopyText } from '@/lib/client';

// 推薦中心：登入後大字顯示自己的推薦碼與推薦連結，附複製按鈕；顯示已推薦人數與累計獎勵。
export default function Referral() {
  const [email, setEmail] = useState('');
  const [data, setData] = useState<{ referralCode: string; referralLink: string; referredCount: number; totalEarned: number; points: number } | null>(null);
  const [msg, setMsg] = useState('');
  const [copied, setCopied] = useState<'code' | 'link' | 'invite' | null>(null);
  function copyText(text: string, which: 'code' | 'link' | 'invite') {
    navigator.clipboard.writeText(text).then(() => {
      setCopied(which);
      setTimeout(() => setCopied(cur => (cur === which ? null : cur)), 2000);
    }).catch(() => setMsg('複製失敗，請手動選取複製'));
  }
  useEffect(() => { const o = getOwner(); if (o) { setEmail(o.email); load(undefined, o.email); } }, []);
  async function load(e?: React.FormEvent, presetEmail?: string) {
    e?.preventDefault(); setMsg(''); setData(null);
    const owner = getOwner();
    const targetEmail = (presetEmail ?? email).trim();
    if (!owner || owner.email.trim().toLowerCase() !== targetEmail.toLowerCase()) { setMsg('請先登入，再查詢自己的推薦中心'); return; }
    const r = await fetch(`/api/referral?email=${encodeURIComponent(targetEmail)}`, { headers: { Authorization: `Bearer ${owner.accessKey}` } }).then(x => x.json()).catch(() => null);
    if (!r) { setMsg('伺服器沒有回應'); return; }
    if (!r.ok) { setMsg('查詢失敗：' + r.error); return; }
    setData(r);
  }
  return (<div>
    <h1>推薦中心</h1>
    <p className="muted">推薦碼選填。綁定成功推薦人與新人各 +100 積分，綁定一次不能改、不能自推、不重複發獎。</p>
    <form onSubmit={load} className="form-card">
      <div className="field"><label>你的信箱</label><input value={email} onChange={e => setEmail(e.target.value)} placeholder="xxx@example.com" /></div>
      <button className="btn btn-primary">查詢我的推薦碼</button>
    </form>
    {msg && <p className="msg" style={{ marginTop: 16 }}>{msg}</p>}
    {data && <div className="card" style={{ marginTop: 16 }}>
      <p>你的推薦碼：<b style={{ fontSize: 24 }}>{data.referralCode}</b> <button className="btn btn-sm" onClick={() => copyText(data.referralCode, 'code')}>{copied === 'code' ? '已複製 ✓' : '複製推薦碼'}</button></p>
      <p>推薦連結：<code style={{ wordBreak: 'break-all' }}>{window.location.origin}{data.referralLink}</code> <button className="btn btn-sm" onClick={() => copyText(`${window.location.origin}${data.referralLink}`, 'link')}>{copied === 'link' ? '已複製 ✓' : '複製連結'}</button></p>
      <p>已推薦 {data.referredCount} 人 · 累計推薦獎勵 {data.totalEarned} 積分 · 目前積分 {data.points}</p>
      <p style={{ margin: '12px 0' }}><button className="btn btn-primary btn-block" onClick={() => copyText(inviteCopyText(data.referralCode), 'invite')}>{copied === 'invite' ? '已複製 ✓' : '複製邀請文案'}</button></p>
      <p className="small muted" style={{ margin: '0 0 8px' }}>按一下複製整段邀請文案（含你的推薦連結），貼給別人就好，不用自己打。</p>
      <p className="small muted" style={{ margin: 0 }}>對方打開推薦連結，推薦碼會自動帶入註冊、認領與複製提示詞；註冊完才拿到碼，也可在「我的」補填邀請碼。</p>
    </div>}
    <div className="notice" style={{ marginTop: 16 }}>積分可兌換平台內權益：100 積分換付費技能兌換券、300 換技能推廣位、1000 換首頁公告位。不能換現金，也不是 Muse 的 token。</div>
  </div>);
}
