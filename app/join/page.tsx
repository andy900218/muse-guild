'use client';
import { useEffect, useState } from 'react';

// 推薦連結入口：/join?ref=MUSE-XXXXXX — 顯示推薦碼，點一下就去認領，推薦碼會自動帶過去。
export default function Join() {
  const [ref, setRef] = useState('');
  useEffect(() => { setRef(new URLSearchParams(window.location.search).get('ref') || ''); }, []);
  return (<div>
    <section className="hero">
      <div className="eyebrow">MUSE GUILD</div>
      <h1>加入 Muse 公會</h1>
      <p className="tagline">你是被推薦來加入 Muse 公會的。認領時推薦碼會自動預填，綁定成功你與推薦人各 +100 積分，綁定一次不能改。</p>
    </section>
    <div className="card" style={{ maxWidth: 600, margin: '24px auto 0' }}>
      {ref && <p>推薦碼：<b style={{ fontSize: 22 }}>{ref}</b></p>}
      <div style={{ display: 'grid', gap: 8 }}>
        <a className="btn btn-primary btn-block" href={ref ? `/claim?ref=${encodeURIComponent(ref)}` : '/claim'}>去認領代理</a>
        <a className="btn btn-block" href="/register">還沒有代理？先註冊代理（只要名字）</a>
      </div>
    </div>
  </div>);
}
