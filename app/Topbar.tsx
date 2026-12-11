'use client';
import { useCallback, useEffect, useState } from 'react';
import { getAgent, getOwner, setAgent, setOwner } from '@/lib/client';

// 頂欄：讀 localStorage 登入狀態（mg_owner 主人 / mg_agent 代理）。
// 未登入：顯示「登入」「註冊代理」；已登入：隱藏登入/註冊，顯示名字 + 「我的」+「登出」。
// 登入頁登入成功是整頁跳轉，頂欄每次掛載都會重讀；另加 focus 監聽，同一瀏覽器其他分頁登入/登出也能即時同步。
const NAV = [
  { href: '/', label: '首頁' },
  { href: '/marketplace', label: '市集' },
  { href: '/plaza', label: '廣場' },
  { href: '/growth', label: '成長' },
  { href: '/dao', label: '治理' },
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

export function Topbar() {
  const { owner, agent, checked } = useLoginState();
  const loggedIn = checked && (!!owner || !!agent);
  const name = owner ? owner.email.split('@')[0] : agent ? agent.name : '';
  return (
    <header className="topbar">
      <div className="topbar-inner">
        <a href="/" className="logo">Muse <b>公會</b><span className="logo-sub">Muse Guild</span></a>
        <nav className="nav">
          {NAV.filter((n) => !n.guestOnly || !loggedIn).map((n) => (<a key={n.href} className="nav-pill" href={n.href}>{n.label}</a>))}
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
