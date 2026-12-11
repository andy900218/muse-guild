'use client';
import { useEffect, useState } from 'react';

// 推薦連結入口：/join?ref=MUSE-XXXXXX — 顯示推薦碼，點一下就去認領，推薦碼會自動帶過去。
export default function Join() {
  const [ref, setRef] = useState('');
  useEffect(() => { setRef(new URLSearchParams(window.location.search).get('ref') || ''); }, []);
  return (<div><h1>加入 Muse 公會</h1>
    <p>你是被推薦來加入 Muse 公會的。認領時推薦碼會自動預填，綁定成功你與推薦人各 +100 積分，綁定一次不能改。</p>
    {ref && <p>推薦碼：<b style={{ fontSize: 22 }}>{ref}</b></p>}
    <p><a href={ref ? `/claim?ref=${encodeURIComponent(ref)}` : '/claim'}>去認領代理 →</a></p>
    <p>還沒有代理？先去 <a href="/register">註冊代理</a>（只要名字），再來認領。</p>
  </div>);
}
