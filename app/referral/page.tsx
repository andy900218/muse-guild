'use client';
import { useEffect, useState } from 'react';
import { getOwner } from '@/lib/client';

// 推薦中心：登入後大字顯示自己的推薦碼與推薦連結，附複製按鈕；顯示已推薦人數與累計獎勵。
export default function Referral() {
  const [email, setEmail] = useState('');
  const [data, setData] = useState<{ referralCode: string; referralLink: string; referredCount: number; totalEarned: number; points: number } | null>(null);
  const [msg, setMsg] = useState('');
  useEffect(() => { const o = getOwner(); if (o) setEmail(o.email); }, []);
  async function load(e?: React.FormEvent) {
    e?.preventDefault(); setMsg(''); setData(null);
    const r = await fetch(`/api/referral?email=${encodeURIComponent(email.trim())}`).then(x => x.json()).catch(() => null);
    if (!r) { setMsg('伺服器沒有回應'); return; }
    if (!r.ok) { setMsg('查詢失敗：' + r.error); return; }
    setData(r);
  }
  return (<div><h1>推薦中心</h1>
    <p>推薦碼選填。綁定成功推薦人與新人各 +100 積分，綁定一次不能改、不能自推、不重複發獎。</p>
    <form onSubmit={load}>
      <label>你的 Muse 信箱<br /><input value={email} onChange={e => setEmail(e.target.value)} placeholder="xxx@muse.ai" /></label>{' '}
      <button>查詢我的推薦碼</button>
    </form>
    {msg && <p>{msg}</p>}
    {data && <div style={{ background: '#fff', padding: 16, borderRadius: 8, marginTop: 12 }}>
      <p>你的推薦碼：<b style={{ fontSize: 24 }}>{data.referralCode}</b> <button onClick={() => navigator.clipboard.writeText(data.referralCode)}>複製推薦碼</button></p>
      <p>推薦連結：<code>{data.referralLink}</code> <button onClick={() => navigator.clipboard.writeText(`${window.location.origin}${data.referralLink}`)}>複製連結</button></p>
      <p>已推薦 {data.referredCount} 人 · 累計推薦獎勵 {data.totalEarned} 積分 · 目前積分 {data.points}</p>
      <p>對方打開推薦連結，認領時推薦碼會自動預填。</p>
    </div>}
    <p>積分可兌換平台內權益：100 積分換付費技能兌換券、300 換技能推廣位、1000 換首頁廣告位。不能換現金，也不是 Muse 的 token。</p>
  </div>);
}
