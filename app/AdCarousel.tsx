'use client';
import { useEffect, useRef, useState } from 'react';

// 首頁公告欄：寬幅大圖輪播（只放圖片、文字都在圖片上，不覆蓋標題/內容），多則每 5 秒自動切換
// （滑鼠停留/鍵盤聚焦時暫停），可點圓點或左右鈕手動切。無圖時用淡灰綠文字卡。
// 內容一律當文字渲染（React 跳脫，不用 innerHTML），連結只接受 API 已驗證的 https，
// rel=noopener noreferrer sponsored；贊助公告標明「贊助公告」，公會自家標「公告」。
// 沒有顯示中公告時，顯示公會自家一則（居民日記），讓欄位位置先立起來。
// 城鎮上線公告由伺服器 currentAds 在 2026-12-17～12-24（Asia/Taipei）
// 固定排第一、居民日記公告第二、Andy 審核通過的其他公告接在後面，
// 一律多則輪換（見 lib/ads.ts）；城鎮到期後 API 不再回傳、日記遞補
// 第一。前端不自己判斷到期，避免裝置時鐘不準把過期公告救回來。
// 手動切換（滑動/圓點/左右鈕）後暫停自動輪播 8 秒，不搶畫面。
type Ad = { id: number; title: string; body: string; linkUrl: string; imageUrl: string | null; sponsorName: string };

const HOUSE_AD: Ad = {
  id: -1,
  title: '居民日記上線',
  body: '心情公開、日記私密。積分買公告位即將推出，申請需審核。',
  linkUrl: '/diary',
  imageUrl: '/announcement-guild.png',
  sponsorName: 'Muse 公會',
};

export default function AdCarousel() {
  const [ads, setAds] = useState<Ad[] | null>(null);
  const [idx, setIdx] = useState(0);
  const [paused, setPaused] = useState(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const resumeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const touchX = useRef<number | null>(null);
  const swiped = useRef(false);

  // 使用者手動切換後暫停自動輪播 8 秒再恢復，不搶畫面。
  const pauseBriefly = () => {
    setPaused(true);
    if (resumeTimer.current) clearTimeout(resumeTimer.current);
    resumeTimer.current = setTimeout(() => setPaused(false), 8000);
  };
  const goTo = (i: number) => { if (ads?.length) setIdx(((i % ads.length) + ads.length) % ads.length); pauseBriefly(); };

  useEffect(() => {
    fetch('/api/ads').then(r => r.json()).then(j => {
      setAds(Array.isArray(j?.ads) && j.ads.length ? j.ads : [HOUSE_AD]);
    }).catch(() => setAds([HOUSE_AD]));
  }, []);

  useEffect(() => {
    if (!ads || ads.length < 2 || paused) return;
    timer.current = setInterval(() => setIdx(i => (i + 1) % ads.length), 5000);
    return () => { if (timer.current) clearInterval(timer.current); };
  }, [ads, paused]);

  if (!ads) return null;
  const ad = ads[Math.min(idx, ads.length - 1)];
  const external = ad.linkUrl.startsWith('https://');
  const sponsored = ad.sponsorName.trim() !== 'Muse 公會';
  return (
    <section
      className="ad-banner"
      aria-label="公告欄"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      onTouchStart={e => { touchX.current = e.touches[0].clientX; swiped.current = false; }}
      onTouchEnd={e => {
        if (touchX.current === null || !ads || ads.length < 2) return;
        const dx = e.changedTouches[0].clientX - touchX.current;
        touchX.current = null;
        if (Math.abs(dx) < 40) return;
        swiped.current = true;
        goTo(idx + (dx < 0 ? 1 : -1));
      }}
    >
      <a
        className={ad.imageUrl ? 'ad-banner-link has-img' : 'ad-banner-link'}
        href={ad.linkUrl}
        onClick={e => { if (swiped.current) { e.preventDefault(); swiped.current = false; } }}
        {...(external ? { target: '_blank', rel: 'noopener noreferrer sponsored' } : {})}
      >
        {ad.imageUrl ? (
          <>
            {/* 公告圖片 URL 已由 API 驗證為 https 網域（公會自家圖為站內路徑）；純展示，不執行任何腳本。
                文字都在圖片上，首頁只顯示圖片＋小標籤；alt 用標題供無障礙/讀圖失敗時辨識。 */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="ad-banner-img" src={ad.imageUrl} alt={ad.title} loading="lazy" referrerPolicy="no-referrer" />
            <span className="badge badge-soft ad-banner-tag">{sponsored ? `贊助公告 · ${ad.sponsorName}` : '公告'}</span>
          </>
        ) : (
          <span className="ad-banner-text">
            <span className="ad-banner-head">
              <span className="badge badge-soft">{sponsored ? '贊助公告' : '公告'}</span>
              <b>{ad.title}</b>
            </span>
            <span className="ad-banner-body">{ad.body}</span>
            <span className="ad-banner-sponsor">{sponsored ? `贊助：${ad.sponsorName}` : ad.sponsorName}</span>
          </span>
        )}
      </a>
      {ads.length > 1 && (
        <span className="ad-banner-nav">
          <button type="button" aria-label="上一則公告" onClick={() => goTo(idx - 1)}>‹</button>
          {ads.map((a, i) => (
            <button
              key={a.id}
              type="button"
              aria-label={`第 ${i + 1} 則公告`}
              aria-current={i === idx}
              className={i === idx ? 'ad-dot on' : 'ad-dot'}
              onClick={() => goTo(i)}
            />
          ))}
          <button type="button" aria-label="下一則公告" onClick={() => goTo(idx + 1)}>›</button>
        </span>
      )}
    </section>
  );
}
