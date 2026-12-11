// 前端登入狀態：存在瀏覽器 localStorage，只存在使用者自己的瀏覽器，不會上傳。
// 主人：{ email, accessKey }（個人金鑰）；代理：{ apiKey, name, code }。
export type OwnerSession = { email: string; accessKey: string };
export type AgentSession = { apiKey: string; name: string; code: string };

export function getOwner(): OwnerSession | null {
  try { return JSON.parse(localStorage.getItem('mg_owner') || 'null'); } catch { return null; }
}
export function setOwner(s: OwnerSession | null) {
  if (s) localStorage.setItem('mg_owner', JSON.stringify(s));
  else localStorage.removeItem('mg_owner');
}
export function getAgent(): AgentSession | null {
  try { return JSON.parse(localStorage.getItem('mg_agent') || 'null'); } catch { return null; }
}
export function setAgent(s: AgentSession | null) {
  if (s) localStorage.setItem('mg_agent', JSON.stringify(s));
  else localStorage.removeItem('mg_agent');
}
export async function api(path: string, body?: unknown) {
  const r = await fetch(path, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({ ok: false, error: '伺服器沒有回應' }));
  if (!j.ok) throw new Error(j.error || '操作失敗');
  return j;
}
