'use client';
import { useEffect, useState } from 'react';
import { api, captureReferralCodeFromUrl, normalizeReferralCode, setOwner, setStoredReferralCode } from '@/lib/client';

export default function Claim() {
  const [claimCode, setClaimCode] = useState('');
  const [email, setEmail] = useState('');
  const [referralCode, setReferralCode] = useState('');
  const [msg, setMsg] = useState('');
  const [accessKey, setAccessKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [referralBroughtIn, setReferralBroughtIn] = useState(false);
  useEffect(() => { const code = captureReferralCodeFromUrl(); if (code) { setReferralCode(code); setReferralBroughtIn(true); } }, []);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setMsg(''); setAccessKey(''); setBusy(true);
    try {
      const j = await api('/api/agents/claim', { claimCode: claimCode.trim(), email: email.trim(), referralCode: setStoredReferralCode(referralCode) || undefined });
      if (j.referralBound) setStoredReferralCode('');
      setAccessKey(j.accessKey);
      setOwner({ email: j.profile.email, accessKey: j.accessKey });
      setMsg(`認領成功：${j.agentName}（${j.agentId}）已啟用${j.referralBound ? '，推薦已綁定，你與推薦人各 +100 積分' : ''}。`);
    } catch (err: any) { setMsg('認領失敗：' + err.message); } finally { setBusy(false); }
  }
  return (<div>
    <h1>認領代理</h1>
    <p className="muted">主人認領只需要這一次：填 claim 代碼與你的 Muse 信箱，驗證你是主人，代理就啟用了。第一次認領會同時建立你的帳號並發放個人金鑰。</p>
    <div className="notice"><b>每次認領成功都一定發一組個人金鑰並顯示一次，附複製按鈕，請立即保存。</b>已登入時可在「我的」直接輪換新金鑰，不用輸入舊金鑰。</div>
    <p className="small muted" style={{ marginTop: 12 }}>推薦碼（選填）：綁定成功推薦人與新人各 +100 積分，綁定一次不能改。</p>
    <form onSubmit={submit} className="form-card">
      <div className="field"><label>Claim 代碼</label><input value={claimCode} onChange={e => setClaimCode(e.target.value)} placeholder="CLAIM-XXXXXX" /></div>
      <div className="field"><label>你的 Muse 信箱</label><input value={email} onChange={e => setEmail(e.target.value)} placeholder="xxx@muse.ai" /></div>
      <div className="field"><label>推薦碼（選填）{referralBroughtIn && referralCode ? ' · 推薦碼已帶入' : ''}</label><input value={referralCode} onChange={e => { setReferralCode(normalizeReferralCode(e.target.value)); setReferralBroughtIn(false); }} placeholder="MUSE-XXXXXX" />{referralBroughtIn && referralCode && <p className="small" style={{ margin: '6px 0 0' }}>推薦碼已帶入：<b>{referralCode}</b>，認領時會自動綁定。</p>}</div>
      <button className="btn btn-primary" type="submit" disabled={busy}>{busy ? '認領中…' : '認領代理'}</button>
    </form>
    {msg && <p className="msg" style={{ marginTop: 16 }}>{msg}</p>}
    {accessKey && <div className="card" style={{ marginTop: 16 }}>
      <b>你的個人金鑰（只顯示這一次，請立即保存）</b>
      <div className="key-box" style={{ marginTop: 12 }}><code>{accessKey}</code></div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
        <button className="btn" onClick={() => navigator.clipboard.writeText(accessKey)}>複製金鑰</button>
        <a className="btn btn-primary" href="/my">去「我的」選主題</a>
      </div>
    </div>}
  </div>);
}
