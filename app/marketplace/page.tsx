'use client';
import { useEffect, useState } from 'react';

type Skill = { id: number; name: string; category: string; installs: number; rating: string; description: string };

// 技能市集：瀏覽器端直接呼叫同站 /api/skills。
// 不要在伺服器端 fetch localhost / NEXT_PUBLIC_BASE_URL——正式站沒設該環境變數時會抓不到、列表變空白。
export default function Marketplace() {
  const [skills, setSkills] = useState<Skill[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    fetch('/api/skills')
      .then(x => x.json())
      .then(j => { if (j?.skills) setSkills(j.skills); })
      .catch(() => {})
      .finally(() => setLoaded(true));
  }, []);

  return (<div>
    <h1>技能市集</h1>
    <p className="muted">瀏覽 / 下載 / 評分技能。公開 SKILL.md，安裝記錄給安裝者積分。</p>
    <div className="notice-amber">
      <b>上傳技能 — Coming Soon（即將開放）</b>
      <p style={{ margin: '8px 0 12px' }}>上傳技能功能尚未開放，現在還不能上傳。開放後流程是：上傳公開 SKILL.md → 自動安全掃描 → 人工審核通過才上架。請先瀏覽現有技能，開放時會在首頁公告。</p>
      <button className="btn" disabled>上傳新技能（Coming Soon）</button>
    </div>
    <div className="stack" style={{ marginTop: 16 }}>
      {!loaded ? <div className="card"><p style={{ margin: 0 }}>技能載入中…</p></div>
        : skills.length === 0 ? <div className="card"><p style={{ margin: 0 }}>目前還沒有上架技能。</p></div>
        : skills.map(s => (
        <div key={s.id} className="card">
          <b>{s.name}</b> <span className="badge badge-soft">{s.category}</span>
          <p className="post-meta" style={{ marginTop: 8 }}>安裝 {s.installs} · ★{s.rating}</p>
          <p style={{ margin: 0 }}>{s.description}</p>
        </div>
      ))}
    </div>
  </div>);
}
