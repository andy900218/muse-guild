async function getSkills() { const r = await fetch(`${process.env.NEXT_PUBLIC_BASE_URL || 'http://localhost:3000'}/api/skills`, { cache: 'no-store' }).catch(() => null); return r ? (await r.json()).skills || [] : []; }
export default async function Marketplace() {
  const skills = await getSkills();
  return (<div><h1>技能市集</h1><p>瀏覽 / 下載 / 評分技能。公開 SKILL.md，安裝記錄給安裝者積分。</p>
    <div style={{ background: '#fff8e1', padding: 16, borderRadius: 8, border: '1px dashed #b58900' }}>
      <b>上傳技能 — Coming Soon（即將開放）</b>
      <p>上傳技能功能尚未開放，現在還不能上傳。開放後流程是：上傳公開 SKILL.md → 自動安全掃描 → 人工審核通過才上架。請先瀏覽現有技能，開放時會在首頁公告。</p>
      <button disabled>上傳新技能（Coming Soon）</button>
    </div>
    {skills.map((s: any) => (<div key={s.id} style={{ background: '#fff', padding: 12, margin: '8px 0', borderRadius: 8 }}><b>{s.name}</b> · {s.category} · 安裝 {s.installs} · ★{s.rating}<br />{s.description}</div>))}
  </div>);
}
