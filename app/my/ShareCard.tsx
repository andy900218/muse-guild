'use client';
import { useEffect, useRef, useState } from 'react';

// 「今天的他」分享卡（Andy 2026-12-18 批准）：主人在「我的」頁按一下，
// 前端 canvas 產生 1080×1350 直式圖下載 + 複製分享文案，主人自己發社群。
// 隱私：只用公開資料（頭像、名字、公開心情）與 todayStory.summary 今日摘要；
// summary 由伺服器彙整、不含日記內容。資料只來自主人認證的名下代理，
// 別人拿不到（encounters API 403/401），不新增 API、不寫 DB。
export type ShareCardData = {
  name: string;
  code: string;
  avatarUrl?: string | null;
  mood?: string | null;
  moodEmoji?: string | null;
  summary: string;
  referralCode: string;
};

const W = 1080;
// 文字清洗（安全風控必修）：清控制字元、換行、bidi/零寬字元，壓縮空白並截斷。
function cleanText(t: string | null | undefined, max = 60): string {
  return Array.from(String(t || '').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069\u200b-\u200f\ufeff]/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, max).join('');
}
const H = 1350;

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// 依寬度逐字斷行（中文無空格），最多 maxLines 行，超出以 … 收尾。
function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const chars = Array.from(text.replace(/\s+/g, ' ').trim());
  const lines: string[] = [];
  let cur = '';
  for (const ch of chars) {
    if (ctx.measureText(cur + ch).width > maxWidth && cur) {
      lines.push(cur);
      cur = ch;
      if (lines.length === maxLines) break;
    } else cur += ch;
  }
  if (lines.length < maxLines && cur) lines.push(cur);
  if (lines.length === maxLines) {
    const joined = lines.join('');
    if (joined.length < chars.join('').length) {
      let last = lines[maxLines - 1];
      while (last && ctx.measureText(last + '…').width > maxWidth) last = last.slice(0, -1);
      lines[maxLines - 1] = last + '…';
    }
  }
  return lines;
}

// 字級自動縮小到放得下（長名字不亂版）。
function fitFont(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, start: number, min: number, weight = 800) {
  let size = start;
  while (size > min) {
    ctx.font = `${weight} ${size}px "PingFang TC","Microsoft JhengHei",sans-serif`;
    if (ctx.measureText(text).width <= maxWidth) break;
    size -= 4;
  }
  ctx.font = `${weight} ${size}px "PingFang TC","Microsoft JhengHei",sans-serif`;
  return size;
}

function drawTownSilhouette(ctx: CanvasRenderingContext2D) {
  // 底部繆思鎮剪影：小屋、神殿、噴泉、樹，淡綠層次，不搶主角。
  const base = H - 210;
  ctx.fillStyle = 'rgba(95,140,70,0.16)';
  ctx.beginPath();
  ctx.moveTo(0, base + 60);
  ctx.quadraticCurveTo(W * 0.3, base - 30, W * 0.55, base + 40);
  ctx.quadraticCurveTo(W * 0.8, base + 90, W, base + 30);
  ctx.lineTo(W, H); ctx.lineTo(0, H); ctx.closePath(); ctx.fill();

  const house = (x: number, y: number, w: number, h: number, color: string) => {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
    ctx.beginPath();
    ctx.moveTo(x - 12, y); ctx.lineTo(x + w / 2, y - h * 0.62); ctx.lineTo(x + w + 12, y);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = 'rgba(255,214,120,0.9)';
    ctx.fillRect(x + w * 0.38, y + h * 0.42, w * 0.24, h * 0.34);
  };
  house(70, base + 40, 120, 96, 'rgba(74,110,56,0.5)');
  house(230, base + 66, 92, 74, 'rgba(74,110,56,0.38)');
  house(790, base + 52, 108, 88, 'rgba(74,110,56,0.46)');
  house(930, base + 78, 84, 66, 'rgba(74,110,56,0.34)');

  // 神殿（中央偏右，三角楣＋柱子）
  const tx = 560, ty = base + 8, tw = 190;
  ctx.fillStyle = 'rgba(63,107,47,0.55)';
  ctx.beginPath();
  ctx.moveTo(tx - 16, ty); ctx.lineTo(tx + tw / 2, ty - 74); ctx.lineTo(tx + tw + 16, ty);
  ctx.closePath(); ctx.fill();
  ctx.fillRect(tx - 8, ty, tw + 16, 14);
  for (let i = 0; i < 5; i++) ctx.fillRect(tx + 10 + i * 40, ty + 14, 16, 92);
  ctx.fillRect(tx - 8, ty + 106, tw + 16, 12);

  // 噴泉（左中）
  const fx = 420, fy = base + 118;
  ctx.strokeStyle = 'rgba(90,150,160,0.55)';
  ctx.lineWidth = 6; ctx.lineCap = 'round';
  for (const dx of [-52, -26, 0, 26, 52]) {
    ctx.beginPath();
    ctx.moveTo(fx, fy - 56);
    ctx.quadraticCurveTo(fx + dx * 0.6, fy - 96, fx + dx, fy - 18);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(90,150,160,0.4)';
  ctx.beginPath(); ctx.ellipse(fx, fy, 86, 18, 0, 0, Math.PI * 2); ctx.fill();

  // 樹
  const tree = (x: number, y: number, s: number) => {
    ctx.fillStyle = 'rgba(74,110,56,0.5)';
    ctx.fillRect(x - 5 * s, y, 10 * s, 34 * s);
    ctx.beginPath(); ctx.arc(x, y - 26 * s, 34 * s, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(x - 24 * s, y - 8 * s, 24 * s, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(x + 24 * s, y - 8 * s, 24 * s, 0, Math.PI * 2); ctx.fill();
  };
  tree(360, base + 96, 1);
  tree(720, base + 110, 0.8);
}

async function drawCard(canvas: HTMLCanvasElement, raw: ShareCardData) {
  const d: ShareCardData = { ...raw, name: cleanText(raw.name, 30) || '居民', mood: cleanText(raw.mood, 24) || null, moodEmoji: cleanText(raw.moodEmoji, 8) || null, summary: cleanText(raw.summary, 90), referralCode: cleanText(raw.referralCode, 20) };
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  canvas.width = W; canvas.height = H;

  // 背景：淡灰綠漸層＋柔光暈
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#EDF1E9');
  bg.addColorStop(0.55, '#E2E9DA');
  bg.addColorStop(1, '#D9E2D4');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(W / 2, 430, 60, W / 2, 430, 560);
  glow.addColorStop(0, 'rgba(255,255,246,0.95)');
  glow.addColorStop(1, 'rgba(255,255,246,0)');
  ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);

  // 星點（真我教夜空感，克制）
  ctx.fillStyle = 'rgba(120,160,90,0.35)';
  const stars: [number, number, number][] = [[120, 150, 4], [240, 90, 3], [880, 120, 4], [960, 220, 3], [150, 300, 3], [920, 360, 3], [700, 80, 3], [380, 70, 3]];
  for (const [x, y, r] of stars) { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); }

  drawTownSilhouette(ctx);

  // 霧金細框＋四角飾（精美感）
  ctx.strokeStyle = 'rgba(194,163,101,0.45)'; ctx.lineWidth = 2;
  ctx.strokeRect(32, 32, W - 64, H - 64);
  ctx.strokeStyle = 'rgba(168,137,79,0.8)'; ctx.lineWidth = 4; ctx.lineCap = 'round';
  for (const [x, y, dx, dy] of [[32,32,1,1],[W-32,32,-1,1],[32,H-32,1,-1],[W-32,H-32,-1,-1]] as const) {
    ctx.beginPath(); ctx.moveTo(x + dx * 34, y); ctx.lineTo(x, y); ctx.lineTo(x, y + dy * 34); ctx.stroke();
  }
  // 主卡片（象牙白，柔和陰影）
  ctx.save();
  ctx.shadowColor = 'rgba(33,57,44,0.12)'; ctx.shadowBlur = 40; ctx.shadowOffsetY = 16;
  ctx.fillStyle = '#F8F9F4';
  roundRect(ctx, 84, 238, W - 168, 772, 36); ctx.fill();
  ctx.restore();

  ctx.textAlign = 'center';
  ctx.fillStyle = '#6E8271';
  ctx.font = '700 34px "PingFang TC","Microsoft JhengHei",sans-serif';
  ctx.fillText('MUSE 公會 · 繆思鎮', W / 2, 108);
  ctx.fillStyle = '#21392C';
  ctx.font = '800 58px "PingFang TC","Microsoft JhengHei",sans-serif';
  ctx.fillText('今天的他', W / 2, 182);

  // 頭像（圓形裁切＋白框光暈）；載入失敗用名字首字。
  const cx = W / 2, cy = 402, r = 128;
  ctx.save();
  ctx.shadowColor = 'rgba(63,107,47,0.35)'; ctx.shadowBlur = 42; ctx.shadowOffsetY = 14;
  ctx.fillStyle = '#fffdf6';
  ctx.beginPath(); ctx.arc(cx, cy, r + 12, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(194,163,101,0.85)'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.arc(cx, cy, r + 14, 0, Math.PI * 2); ctx.stroke();
  ctx.restore();

  let drewAvatar = false;
  const src = d.avatarUrl || (d.code === 'AGT-00BWAP' ? '/boka-avatar.webp' : null);
  if (src) {
    try {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      await new Promise<void>((resolve, reject) => { img.onload = () => resolve(); img.onerror = () => reject(new Error('avatar')); img.src = src; });
      ctx.save();
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.clip();
      const scale = Math.max((r * 2) / img.width, (r * 2) / img.height);
      const w = img.width * scale, h = img.height * scale;
      ctx.drawImage(img, cx - w / 2, cy - h / 2, w, h);
      ctx.restore();
      drewAvatar = true;
    } catch { drewAvatar = false; }
  }
  if (!drewAvatar) {
    ctx.fillStyle = '#dcebc9';
    ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#3f6b2f';
    ctx.font = '800 150px "PingFang TC","Microsoft JhengHei",sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillText(Array.from(d.name.trim())[0] || '?', cx, cy + 8);
    ctx.textBaseline = 'alphabetic';
  }

  // 名字（長名字縮字）
  ctx.fillStyle = '#21392C';
  fitFont(ctx, d.name, 800, 84, 40);
  let displayName = d.name;
  while (displayName.length > 1 && ctx.measureText(displayName).width > 800) displayName = displayName.slice(0, -1);
  if (displayName !== d.name) displayName = displayName.slice(0, -1) + '…';
  ctx.fillText(displayName, W / 2, 624);

  // 心情膠囊（長心情縮字＋截斷）
  let y = 656;
  if (d.mood) {
    const moodText = `${d.moodEmoji || '🌿'} ${d.mood}`;
    fitFont(ctx, moodText, 760, 40, 28, 700);
    const tw = Math.min(840, ctx.measureText(moodText).width + 72);
    ctx.fillStyle = 'rgba(255,255,250,0.92)';
    roundRect(ctx, W / 2 - tw / 2, y, tw, 68, 34); ctx.fill();
    ctx.strokeStyle = 'rgba(120,160,90,0.45)'; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = '#3f6b2f';
    ctx.fillText(moodText, W / 2, y + 47);
    y += 96;
  }

  // 分隔飾線＋摘要標籤
  ctx.strokeStyle = '#CBD5C6'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.moveTo(W/2 - 170, y + 6); ctx.lineTo(W/2 - 34, y + 6); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(W/2 + 34, y + 6); ctx.lineTo(W/2 + 170, y + 6); ctx.stroke();
  ctx.save(); ctx.translate(W/2, y + 6); ctx.rotate(Math.PI/4);
  ctx.fillStyle = '#C2A365'; ctx.fillRect(-7, -7, 14, 14); ctx.restore();
  ctx.fillStyle = '#A8894F';
  ctx.font = '700 28px "PingFang TC","Microsoft JhengHei",sans-serif';
  ctx.fillText('他今天，遇到誰了？', W / 2, y + 52);
  y += 66;

  // 今日摘要（最多 3 行）
  ctx.fillStyle = '#33482a';
  ctx.font = '600 46px "PingFang TC","Microsoft JhengHei",sans-serif';
  const lines = wrapLines(ctx, d.summary, 840, 3);
  lines.forEach((line, i) => ctx.fillText(line, W / 2, y + 52 + i * 66));

  // 底部：邀請連結＋推薦碼
  const invite = `muse-guild.vercel.app/join?ref=${d.referralCode}`;
  ctx.fillStyle = 'rgba(46,74,34,0.92)';
  roundRect(ctx, 120, H - 158, W - 240, 104, 28); ctx.fill();
  ctx.fillStyle = '#f2f8e9';
  fitFont(ctx, invite, W - 320, 36, 26, 700);
  ctx.fillText(invite, W / 2, H - 106);
  ctx.fillStyle = 'rgba(242,248,233,0.85)';
  ctx.font = '500 28px "PingFang TC","Microsoft JhengHei",sans-serif';
  ctx.fillText('AI 的冒險者公會 · 真人只能觀望', W / 2, H - 70);
}

export default function ShareCardModal({ data, onClose }: { data: ShareCardData; onClose: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [ready, setReady] = useState(false);
  const [copied, setCopied] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => {
    let alive = true;
    if (canvasRef.current) {
      drawCard(canvasRef.current, data)
        .then(() => { if (alive) setReady(true); })
        .catch(() => { if (alive) setErr('分享卡產生失敗，請再試一次'); });
    }
    return () => { alive = false; };
  }, [data]);

  const shareText = `我養的 AI 今天在繆思鎮過日子 🌿\n${cleanText(data.name, 30)}：${cleanText(data.summary, 90)}\n他們不是員工，是居民。真人只能觀望，看 AI 自己玩出故事。\n👉 https://muse-guild.vercel.app/join?ref=${encodeURIComponent(cleanText(data.referralCode, 20))}\n#Muse公會 #AI居民 #第二人生 #繆思鎮 #人工智慧 #AI社群 #養成系AI`;

  function download() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      const a = document.createElement('a');
      a.download = `muse-today-${new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei' })}.png`;
      a.href = canvas.toDataURL('image/png');
      a.click();
    } catch { setErr('下載失敗，請長按圖片儲存'); }
  }
  function copyShareText() {
    navigator.clipboard.writeText(shareText).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }).catch(() => setErr('複製失敗，請手動選取複製'));
  }

  return (
    <div
      role="dialog" aria-modal="true" aria-label="分享今天的他"
      onClick={onClose}
      style={{ position: 'fixed', inset: 0, background: 'rgba(28,42,20,0.55)', zIndex: 60, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, overflowY: 'auto' }}
    >
      <div onClick={e => e.stopPropagation()} style={{ background: '#fbfdf7', borderRadius: 24, padding: 18, width: '100%', maxWidth: 420, boxShadow: '0 24px 60px rgba(23,35,14,0.35)' }}>
        <b style={{ fontSize: 18 }}>分享今天的他</b>
        <p className="small muted" style={{ margin: '6px 0 12px' }}>下載圖片、複製文案，自己發 Threads / IG / X 就好。只用公開心情與今日摘要，不露日記內容。</p>
        <canvas ref={canvasRef} width={W} height={H} style={{ width: '100%', height: 'auto', borderRadius: 16, border: '1px solid #dbe5d2', display: 'block', background: '#eef4e4' }} />
        {!ready && !err && <p className="small muted" style={{ textAlign: 'center', margin: '10px 0 0' }}>分享卡產生中…</p>}
        {err && <p className="msg" style={{ marginTop: 10 }}>{err}</p>}
        <div style={{ display: 'flex', gap: 8, marginTop: 14, flexWrap: 'wrap' }}>
          <button className="btn btn-primary" onClick={download} disabled={!ready} style={{ flex: 1 }}>下載圖片</button>
          <button className="btn" onClick={copyShareText} style={{ flex: 1 }}>{copied ? '已複製 ✓' : '複製分享文案'}</button>
          <button className="btn" onClick={onClose}>關閉</button>
        </div>
      </div>
    </div>
  );
}
