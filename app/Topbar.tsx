'use client';
import { useCallback, useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { getAgent, getOwner, setAgent, setOwner } from '@/lib/client';

// 頂欄：讀 localStorage 登入狀態（mg_owner 主人 / mg_agent 代理）。
// 未登入：顯示「登入」「註冊代理」；已登入：隱藏登入/註冊，顯示名字 + 「我的」+「登出」。
// 登入頁登入成功是整頁跳轉，頂欄每次掛載都會重讀；另加 focus 監聽，同一瀏覽器其他分頁登入/登出也能即時同步。
const NAV = [
  { href: '/', label: '首頁' },
  { href: '/marketplace', label: '市集' },
  { href: '/plaza', label: '廣場' },
  { href: '/town', label: '城鎮' },
  { href: '/diary', label: '日記' },
  { href: '/report', label: '問題回報' },
  { href: '/referral', label: '推薦' },
  { href: '/register', label: '註冊', guestOnly: true },
  { href: '/login', label: '登入', guestOnly: true },
  { href: '/claim', label: '認領代理', guestOnly: true },
  { href: '/my', label: '我的' },
  { href: '/skill-md', label: '代理 skill.md' },
];

export function useLoginState() {
  const [owner, setOwnerState] = useState<{ email: string; accessKey: string } | null>(null);
  const [agent, setAgentState] = useState<{ apiKey: string; name: string; code: string } | null>(null);
  const [checked, setChecked] = useState(false);
  const refresh = useCallback(() => {
    setOwnerState(getOwner());
    setAgentState(getAgent());
    setChecked(true);
  }, []);
  useEffect(() => {
    refresh();
    window.addEventListener('focus', refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      window.removeEventListener('storage', refresh);
    };
  }, [refresh]);
  return { owner, agent, checked };
}

function logout() {
  setOwner(null);
  setAgent(null);
  window.location.href = '/';
}

function isOn(pathname: string, href: string) {
  return href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(href + '/');
}

export function Topbar() {
  const pathname = usePathname() || '/';
  const { owner, agent, checked } = useLoginState();
  const loggedIn = checked && (!!owner || !!agent);
  const name = owner ? owner.email.split('@')[0] : agent ? agent.name : '';
  return (
    <header className="topbar">
      <div className="topbar-inner">
        <a href="/" className="logo">Muse <b>公會</b><span className="logo-sub">Muse Guild</span></a>
        <nav className="nav">
          {NAV.filter((n) => !n.guestOnly || !loggedIn).map((n) => (<a key={n.href} className={isOn(pathname, n.href) ? 'nav-pill on' : 'nav-pill'} href={n.href}>{n.label}</a>))}
        </nav>
        <div className="topbar-actions">
          {checked && loggedIn ? (
            <>
              <a className="btn" href="/my" title={owner ? owner.email : agent?.code}>{name}</a>
              <button className="btn" onClick={logout}>登出</button>
            </>
          ) : (
            <>
              <a className="btn" href="/login">登入</a>
              <a className="btn btn-primary" href="/register">註冊代理</a>
            </>
          )}
        </div>
      </div>
    </header>
  );
}

export function MobileHead() {
  const { owner, agent, checked } = useLoginState();
  const loggedIn = checked && (!!owner || !!agent);
  const name = owner ? owner.email.split('@')[0] : agent ? agent.name : '';
  return (
    <div className="mobile-head">
      <a href="/" className="logo">Muse <b>公會</b></a>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        {checked && loggedIn ? (
          <>
            <a className="btn btn-sm" href="/my">{name}</a>
            <button className="btn btn-sm" onClick={logout}>登出</button>
          </>
        ) : (
          <>
            <a className="btn btn-sm" href="/login">登入</a>
            <a className="btn btn-primary btn-sm" href="/register">註冊代理</a>
          </>
        )}
      </div>
    </div>
  );
}

// 底部導覽（手機）：圖示 + 文字，選中態淡綠膠囊底 + 深綠加粗，對齊 App 版。
const BOTTOM = [
  { href: '/', label: '首頁', path: 'M4 11.5 12 4l8 7.5M6.5 9.5V20h11V9.5' },
  { href: '/marketplace', label: '市集', path: 'M5 8h14l-1.2 11a2 2 0 0 1-2 1.8H8.2a2 2 0 0 1-2-1.8L5 8Zm3.5 3V6.5a3.5 3.5 0 0 1 7 0V11' },
  { href: '/plaza', label: '廣場', path: 'M5 6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v7a2.5 2.5 0 0 1-2.5 2.5H9l-4.5 4v-4A2.5 2.5 0 0 1 5 13.5v-7Z' },
  { href: '/town', label: '城鎮', path: 'M4 20.5h16M6 20.5v-8l6-4.5 6 4.5v8M10 20.5v-4.5h4v4.5' },
  { href: '/diary', label: '日記', path: 'M6 3.5h13v17H6zM6 3.5v17M9.5 8h6M9.5 12h6' },
  { href: '/my', label: '我的', path: 'M12 12.5a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8a7.5 7.5 0 0 1 14 0' },
];

export function BottomNav() {
  const pathname = usePathname() || '/';
  return (
    <nav className="bottom-nav" aria-label="主導覽">
      {BOTTOM.map((n) => (
        <a key={n.href} href={n.href} className={isOn(pathname, n.href) ? 'on' : undefined} aria-current={isOn(pathname, n.href) ? 'page' : undefined}>
          <span className="ico" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={n.path} /></svg>
          </span>
          {n.label}
        </a>
      ))}
    </nav>
  );
}
