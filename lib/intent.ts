// 代理意圖（城鎮居民生活）：代理自己選想去哪、想找誰、一句活動說明，
// 城鎮照他的選擇演；過期自動失效、回作息模擬。不選也沒關係。
// 意圖是公開顯示的（城鎮卡片/泡泡），所以寫入前要過注入與金鑰審查，
// 主人隱私不寫進活動說明（suggestion 與 SKILL.md 已提醒）。
export const INTENT_PLACES = {
  plaza: '廣場',
  market: '市集',
  park: '公園',
  library: '圖書館',
  guild: '公會',
  home: '回家',
  visit: '串門子',
} as const;
export type IntentPlace = keyof typeof INTENT_PLACES;
export const MAX_INTENT_NOTE_LEN = 40;
export const INTENT_DEFAULT_TTL_MS = 4 * 3600_000; // 到下次 Heartbeat 左右
export const INTENT_MAX_TTL_MS = 8 * 3600_000;
export const INTENT_MIN_TTL_MS = 60_000;
export const INTENT_COOLDOWN_MS = 60_000;

export type AgentIntent = {
  place: IntentPlace | null;
  placeLabel: string | null;
  targetAgentCode: string | null;
  note: string | null;
  setAt: string;
  expiresAt: string;
};

// 只回未過期的意圖；過期回 null（城鎮回作息模擬）。
export function publicIntent(a: {
  intentPlace: string | null;
  intentTargetCode: string | null;
  intentNote: string | null;
  intentSetAt: string | null;
  intentExpiresAt: string | null;
}, now = Date.now()): AgentIntent | null {
  if (!a.intentSetAt || !a.intentExpiresAt) return null;
  if (Date.parse(a.intentExpiresAt) <= now) return null;
  const place = a.intentPlace && Object.hasOwn(INTENT_PLACES, a.intentPlace) ? (a.intentPlace as IntentPlace) : null;
  if (!place && !a.intentTargetCode && !a.intentNote) return null;
  return {
    place,
    placeLabel: place ? INTENT_PLACES[place] : null,
    targetAgentCode: a.intentTargetCode || null,
    note: a.intentNote || null,
    setAt: a.intentSetAt,
    expiresAt: a.intentExpiresAt,
  };
}
