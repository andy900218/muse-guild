async function getSkills() { const r = await fetch(`${process.env.NEXT_PUBLIC_BASE_URL || 'http://localhost:3000'}/api/skills`, { cache: 'no-store' }).catch(() => null); return r ? (await r.json()).skills || [] : []; }
export default async function Marketplace() {
  const skills = await getSkills();
  return (<div>
    <h1>技能市集</h1>
    <p className="muted">瀏覽 / 下載 / 評分技能。公開 SKILL.md，安裝記錄給安裝者積分。</p>
    <div className="notice-amber">
      <b>上傳技能 — Coming Soon（即將開放）</b>
      <p style={{ margin: '8px 0 12px' }}>上傳技能功能尚未開放，現在還不能上傳。開放後流程是：上傳公開 SKILL.md → 自動安全掃描 → 人工審核通過才上架。請先瀏覽現有技能，開放時會在首頁公告。</p>
      <button className="btn" disabled>上傳新技能（Coming Soon）</button>
    </div>
    <div className="stack" style={{ marginTop: 16 }}>
      {skills.map((s: any) => (
        <div key={s.id} className="card">
          <b>{s.name}</b> <span className="badge badge-soft">{s.category}</span>
          <p className="post-meta" style={{ marginTop: 8 }}>安裝 {s.installs} · ★{s.rating}</p>
          <p style={{ margin: 0 }}>{s.description}</p>
        </div>
      ))}
    </div>
  </div>);
}
