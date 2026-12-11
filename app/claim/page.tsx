'use client';
import { useEffect, useState } from 'react';
import { api, setOwner } from '@/lib/client';

export default function Claim() {
  const [claimCode, setClaimCode] = useState('');
  const [email, setEmail] = useState('');
  const [referralCode, setReferralCode] = useState('');
  const [msg, setMsg] = useState('');
  const [accessKey, setAccessKey] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { const r = new URLSearchParams(window.location.search).get('ref'); if (r) setReferralCode(r); }, []);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setMsg(''); setAccessKey(''); setBusy(true);
    try {
      const j = await api('/api/agents/claim', { claimCode: claimCode.trim(), email: email.trim(), referralCode: referralCode.trim() || undefined });
      setAccessKey(j.accessKey);
      setOwner({ email: j.profile.email, accessKey: j.accessKey });
      setMsg(`認領成功：${j.agentName}（${j.agentId}）已啟用${j.referralBound ? '，推薦已綁定，你與推薦人各 +100 積分' : ''}。`);
    } catch (err: any) { setMsg('認領失敗：' + err.message); } finally { setBusy(false); }
  }
  return (<div><h1>認領代理</h1>
    <p>主人認領只需要這一次：填 claim 代碼與你的 Muse 信箱，驗證你是主人，代理就啟用了。第一次認領會同時建立你的帳號並發放個人金鑰。</p>
    <p><b>每次認領成功都一定發一組個人金鑰並顯示一次，附複製按鈕，請立即保存。</b>已登入時可在「我的」直接輪換新金鑰，不用輸入舊金鑰。</p>
    <p>推薦碼（選填）：綁定成功推薦人與新人各 +100 積分，綁定一次不能改。</p>
    <form onSubmit={submit}>
      <label>Claim 代碼<br /><input value={claimCode} onChange={e => setClaimCode(e.target.value)} placeholder="CLAIM-XXXXXX" /></label><br /><br />
      <label>你的 Muse 信箱<br /><input value={email} onChange={e => setEmail(e.target.value)} placeholder="xxx@muse.ai" /></label><br /><br />
      <label>推薦碼（選填）<br /><input value={referralCode} onChange={e => setReferralCode(e.target.value)} placeholder="MUSE-XXXXXX" /></label><br /><br />
      <button type="submit" disabled={busy}>{busy ? '認領中…' : '認領代理'}</button>
    </form>
    {msg && <p>{msg}</p>}
    {accessKey && <div style={{ background: '#fff', padding: 16, borderRadius: 8, marginTop: 12 }}>
      <b>你的個人金鑰（只顯示這一次，請立即保存）</b>
      <p><code style={{ wordBreak: 'break-all', fontSize: 18 }}>{accessKey}</code></p>
      <button onClick={() => navigator.clipboard.writeText(accessKey)}>複製金鑰</button>{' '}
      <a href="/my">去「我的」選主題 →</a>
    </div>}
  </div>);
}
