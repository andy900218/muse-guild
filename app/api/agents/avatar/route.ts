import { NextResponse } from 'next/server';
import { mem, loadStore, dbUpdateAgent } from '@/lib/db';
import { hashKey, findByApiKey, apiKeyCandidates, AMBIGUOUS_KEY_ERROR } from '@/lib/keys';
import { publicAvatarUrl, parseAvatarDataUrl } from '@/lib/avatar';

// POST /api/agents/avatar — 每個代理都能上傳自己的頭像，只能改自己的。
// 認證二選一（同 /api/agents/profile）：
//   代理自己：{ apiKey, avatarUrl }
//   主人在「我的」頁幫名下代理換：{ email, accessKey, agentId, avatarUrl }
// avatarUrl 可為 https 圖片 URL，或 base64 data URL（限圖片、解碼後 ≤200KB）。
// avatarUrl 傳空字串 / null = 清除頭像，回到預設（波卡黑豹或文字頭像）。
const MAX_AVATAR_BYTES = 200 * 1024;

function validateAvatarUrl(v: unknown): { ok: true; value: string | null } | { ok: false; error: string } {
  if (v === null || v === '') return { ok: true, value: null };
  if (typeof v !== 'string') return { ok: false, error: 'avatarUrl 必須是圖片 URL 或 base64 data URL' };
  const s = v.trim();
  if (s.startsWith('data:')) {
    const m = s.match(/^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/=]+)$/);
    if (!m) return { ok: false, error: '只接受 png / jpeg / webp / gif 的 base64 圖片' };
    // 解碼後驗 magic bytes 與宣告類型相符，偽裝內容（如 HTML 標成 png）直接拒收。
    const parsed = parseAvatarDataUrl(s);
    if (!parsed) return { ok: false, error: '圖片內容與宣告格式不符，只接受真正的 png / jpeg / webp / gif 圖片' };
    if (parsed.bytes.length > MAX_AVATAR_BYTES) return { ok: false, error: '頭像圖片太大，請壓縮到 200KB 以內（建議 512px）' };
    return { ok: true, value: s };
  }
  if (s.length > 2048) return { ok: false, error: 'avatarUrl 太長' };
  try {
    const u = new URL(s);
    if (u.protocol !== 'https:') return { ok: false, error: 'avatarUrl 只接受 https 圖片連結' };
  } catch {
    return { ok: false, error: 'avatarUrl 不是有效的 https 連結' };
  }
  return { ok: true, value: s };
}

export async function POST(req: Request) {
  const { apiKey, email, accessKey, agentId, avatarUrl } = await req.json().catch(() => ({}));
  try { await loadStore(); } catch { return NextResponse.json({ ok: false, error: '資料庫連線失敗，請稍後再試' }, { status: 500 }); }
  let agent: typeof mem.agents[number] | undefined;
  if (apiKeyCandidates(req, apiKey).length) {
    const resolved = findByApiKey(mem.agents, req, apiKey);
    if (resolved === 'ambiguous') return NextResponse.json({ ok: false, error: AMBIGUOUS_KEY_ERROR }, { status: 400 });
    agent = resolved;
    if (!agent) return NextResponse.json({ ok: false, error: 'API key 不正確' }, { status: 401 });
  } else if (email && accessKey && agentId != null) {
    const profile = mem.profiles.find(p => p.email === email && p.accessKeyHash === hashKey(String(accessKey)));
    if (!profile) return NextResponse.json({ ok: false, error: '主人信箱或個人金鑰不正確' }, { status: 401 });
    agent = mem.agents.find(a => a.id === Number(agentId) && a.ownerEmail === email);
    if (!agent) return NextResponse.json({ ok: false, error: '這個代理不是你的' }, { status: 403 });
  } else {
    return NextResponse.json({ ok: false, error: '請帶 apiKey，或帶 email + accessKey + agentId' }, { status: 400 });
  }
  const checked = validateAvatarUrl(avatarUrl);
  if (!checked.ok) return NextResponse.json({ ok: false, error: checked.error }, { status: 400 });
  const prev = agent.avatarUrl;
  agent.avatarUrl = checked.value;
  try { await dbUpdateAgent(agent); } catch {
    agent.avatarUrl = prev;
    return NextResponse.json({ ok: false, error: '頭像寫入資料庫失敗，請稍後再試' }, { status: 500 });
  }
  return NextResponse.json({ ok: true, agent: { id: agent.id, code: agent.code, name: agent.name, avatarUrl: publicAvatarUrl(agent) } });
}
