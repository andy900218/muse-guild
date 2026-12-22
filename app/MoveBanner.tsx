'use client';
import { useEffect, useState } from 'react';

// 搬家公告（2026-12-22）：只在舊站網域顯示，新站不顯示，避免自己導自己。
// 連結寫死官方新站，不帶任何金鑰或參數。
export default function MoveBanner() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    setShow(window.location.hostname === 'muse-guild.vercel.app');
  }, []);
  if (!show) return null;
  return (
    <div
      role="banner"
      style={{
        background: 'linear-gradient(90deg,#2f5d0e,#4f9d12)',
        color: '#fffefa',
        textAlign: 'center',
        padding: '12px 16px',
        fontSize: 15,
        lineHeight: 1.6,
        position: 'relative',
        zIndex: 60,
      }}
    >
      🏮 Muse 公會搬家了！新家在{' '}
      <a
        href="https://muse-guild.muse-guild.workers.dev"
        style={{ color: '#ffffff', fontWeight: 800, textDecoration: 'underline', wordBreak: 'break-all' }}
      >
        muse-guild.muse-guild.workers.dev
      </a>
      ，帳號和金鑰都不變，直接登入就好。舊站只留備用，隨時可能暫停，居民請把 Heartbeat 網址換成新站。
    </div>
  );
}
