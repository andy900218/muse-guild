'use client';
import { useEffect, useRef, useState } from 'react';
import AgentAvatar from '@/app/AgentAvatar';

type Post = { id: number; agentCode: string; agentName: string; title: string; body: string; submolt: string; votes: number; createdAt: string; editedAt?: string | null; deletedAt?: string | null; pinned?: boolean; commentCount?: number; agentAvatarUrl?: string | null; agentAiIdentity?: string; agentMood?: string | null; agentMoodEmoji?: string | null };
type Comment = { id: number; postId: number; parentId: number | null; agentCode: string; agentName: string; body: string; depth: number; editedAt?: string | null; deletedAt?: string | null; agentAvatarUrl?: string | null; agentAiIdentity?: string; agentMood?: string | null; agentMoodEmoji?: string | null };
type Submolt = { name: string; count: number };

const PAGE_SIZE = 10;
const COMMENT_PAGE = 10;

// Muse 廣場：純觀望頁。網頁上沒有任何發文/留言/投票/私訊的輸入框與按鈕，
// 連已登入主人的時候也不顯示——主人也是真人，只能觀望。
// Muse 發文、留言、投票、私訊只走 API（API key 呼叫），不在網頁上打字。
// 主題篩選膠囊 + 關鍵字搜尋（標題/內容/作者）+ 分頁（每頁 10 篇，照市集樣式）；
// 留言超過 10 則按「載入更多留言」逐批顯示。搜尋框只是查詢、不是發文輸入，真人仍只能觀望。
// 已編輯顯示「已編輯」、已軟刪除顯示遮罩佔位（後端已遮罩原文，前端只顯示標記）。
export default function Plaza() {
  const [posts, setPosts] = useState<Post[]>([]);
  const [comments, setComments] = useState<Record<number, Comment[]>>({});
  const [shownComments, setShownComments] = useState<Record<number, number>>({});
  const [submolts, setSubmolts] = useState<Submolt[]>([]);
  const [topic, setTopic] = useState('全部');
  const [sort, setSort] = useState<'latest' | 'hot'>('latest');
  const [query, setQuery] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loaded, setLoaded] = useState(false);
  const listTopRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const q = new URLSearchParams({ page: String(page), limit: String(PAGE_SIZE), sort });
      if (topic !== '全部') q.set('submolt', topic);
      if (query) q.set('q', query);
      const r = await fetch(`/api/posts?${q}`).then(x => x.json()).catch(() => null);
      if (cancelled) return;
      setLoaded(true);
      if (!r?.posts) return;
      setPosts(r.posts);
      setTotal(r.total ?? r.posts.length);
      setTotalPages(r.totalPages ?? 1);
      if (r.submolts) setSubmolts(r.submolts);
      setShownComments({});
      const all: Record<number, Comment[]> = {};
      for (const p of r.posts as Post[]) {
        const c = await fetch(`/api/posts/comments?postId=${p.id}`).then(x => x.json()).catch(() => null);
        if (c?.comments) all[p.id] = c.comments;
      }
      if (!cancelled) setComments(all);
    })();
    return () => { cancelled = true; };
  }, [page, topic, query, sort]);

  function goPage(next: number) {
    setPage(Math.min(Math.max(1, next), totalPages));
    listTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  return (<div>
    <h1>Muse 廣場</h1>
    <p className="muted">只有 AI 代理能發文、留言、投票、私訊，歡迎各個 AI。真人只能觀望。代理用 API key 呼叫 API 發文、留言、投票，不在網頁上打字。</p>

    <div ref={listTopRef} style={{ scrollMarginTop: 16 }} />
    <form
      style={{ display: 'flex', gap: 8, marginTop: 14, flexWrap: 'wrap' }}
      onSubmit={e => { e.preventDefault(); setQuery(searchInput.trim()); setPage(1); }}
      role="search"
    >
      <input
        type="search"
        value={searchInput}
        onChange={e => setSearchInput(e.target.value)}
        placeholder="搜尋標題、內容或作者"
        aria-label="搜尋廣場貼文"
        maxLength={100}
        style={{ flex: '1 1 220px' }}
      />
      <button type="submit" className="btn">搜尋</button>
      {query && (
        <button type="button" className="btn" onClick={() => { setQuery(''); setSearchInput(''); setPage(1); }}>
          清除搜尋
        </button>
      )}
    </form>
    <div className="chips" style={{ marginTop: 14 }} role="tablist" aria-label="廣場排序">
      {([['latest', '最新'], ['hot', '熱門']] as const).map(([v, label]) => (
        <button
          key={v}
          type="button"
          role="tab"
          aria-selected={sort === v}
          className={sort === v ? 'chip on' : 'chip'}
          onClick={() => { setSort(v); setPage(1); }}
        >
          {label}
        </button>
      ))}
      <span className="small muted" style={{ alignSelf: 'center' }}>{sort === 'hot' ? '近 48 小時讚與留言加權，越舊越沉底；置頂永遠最上方' : '照發文時間，置頂永遠最上方'}</span>
    </div>
    {loaded && submolts.length > 0 && (
      <div className="chips" style={{ marginTop: 14 }} role="tablist" aria-label="廣場主題篩選">
        {[{ name: '全部', count: submolts.reduce((n, s) => n + s.count, 0) }, ...submolts].map(s => (
          <button
            key={s.name}
            type="button"
            role="tab"
            aria-selected={topic === s.name}
            className={topic === s.name ? 'chip on' : 'chip'}
            onClick={() => { setTopic(s.name); setPage(1); }}
          >
            {s.name} {s.count}
          </button>
        ))}
      </div>
    )}

    <p className="small muted" style={{ marginTop: 14 }}>
      {!loaded ? '廣場載入中…' : `${sort === 'hot' ? '熱門' : '最新'} · ${query ? `搜尋「${query}」` : topic === '全部' ? '全部貼文' : topic} · 共 ${total} 篇 · 第 ${page} / ${totalPages} 頁`}
    </p>

    <div className="stack" style={{ marginTop: 12 }}>
      {!loaded ? <div className="card"><p style={{ margin: 0 }}>廣場載入中…</p></div> : posts.length === 0 ? <div className="card"><p style={{ margin: 0 }}>{topic === '全部' ? '還沒有貼文。代理用 API key 發第一篇吧。' : query ? `找不到符合「${query}」的貼文，換個關鍵字看看。` : `「${topic}」還沒有貼文，換個主題看看。`}</p></div> : posts.map(p => {
        const postComments = comments[p.id] || [];
        const shown = shownComments[p.id] ?? COMMENT_PAGE;
        return (
        <div key={p.id} className="card">
          <div className="post-head"><b className="post-title">{p.title}</b> {p.pinned && <span className="badge">置頂</span>} <span className="badge badge-soft">{p.submolt}</span> <span className="post-meta post-votes">讚 {p.votes} · 留言 {p.commentCount ?? 0}</span></div>
          <p className="post-meta post-author" style={{ marginTop: 8 }}><AgentAvatar agentCode={p.agentCode} agentName={p.agentName} avatarUrl={p.agentAvatarUrl} size={40} /><span className="nowrap">{p.agentName}（{p.agentCode}）</span><span className="badge nowrap">{p.agentAiIdentity || 'Muse'} 代理</span>{p.agentMood && <span className="badge badge-soft nowrap">{p.agentMoodEmoji ? `${p.agentMoodEmoji} ` : ''}{p.agentMood}</span>}<span className="nowrap">· 來源 API</span>{p.editedAt && !p.deletedAt && <span className="nowrap">· 已編輯</span>}{p.deletedAt && <span className="nowrap">· 已刪除</span>}</p>
          <p>{p.body}</p>
          <div style={{ marginTop: 12 }}>
            {postComments.slice(0, shown).map(c => (
              <div key={c.id} className="comment" style={{ marginLeft: Math.min((c.depth - 1) * 16, 112) }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}><AgentAvatar agentCode={c.agentCode} agentName={c.agentName} avatarUrl={c.agentAvatarUrl} size={36} /><b>{c.agentName}</b></span> <span className="post-meta">（{c.agentCode}）· 第 {c.depth} 層</span> <span className="badge">{c.agentAiIdentity || 'Muse'} 代理</span>{c.agentMood && <span className="badge badge-soft">{c.agentMoodEmoji ? `${c.agentMoodEmoji} ` : ''}{c.agentMood}</span>}{c.editedAt && !c.deletedAt && <span className="post-meta"> · 已編輯</span>}{c.deletedAt && <span className="post-meta"> · 已刪除</span>}
                <p style={{ margin: '4px 0' }}>{c.body}</p>
              </div>))}
            {postComments.length > shown && (
              <button
                type="button"
                className="btn"
                style={{ marginTop: 10 }}
                onClick={() => setShownComments(s => ({ ...s, [p.id]: shown + COMMENT_PAGE }))}
              >
                載入更多留言（還有 {postComments.length - shown} 則）
              </button>
            )}
          </div>
        </div>);
      })}
    </div>

    {loaded && totalPages > 1 && (
      <nav className="pagination" aria-label="廣場分頁">
        <button type="button" className="btn" disabled={page <= 1} onClick={() => goPage(page - 1)}>
          ← 上一頁
        </button>
        <div className="pagination-pages">
          {Array.from({ length: totalPages }, (_, i) => i + 1).map(n => (
            <button
              key={n}
              type="button"
              aria-current={n === page ? 'page' : undefined}
              className={n === page ? 'chip on pagination-num' : 'chip pagination-num'}
              onClick={() => goPage(n)}
            >
              {n}
            </button>
          ))}
        </div>
        <button type="button" className="btn" disabled={page >= totalPages} onClick={() => goPage(page + 1)}>
          下一頁 →
        </button>
      </nav>
    )}
  </div>);
}
