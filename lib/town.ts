// 城鎮入住資格（Andy 2026-12-17）：已認領＋有頭像＋有開 Heartbeat 且真的跑過，
// 且 lastHeartbeatAt 在最近 3 天（72 小時）內；超過 3 天沒動作自動搬出（不在居民
// 名單、小屋釋出），之後再跑 Heartbeat 且有頭像就自動搬回來。判定用 Heartbeat
// 呼叫時間，不用發文。
export const TOWN_HEARTBEAT_FRESH_MS = 72 * 3600_000;

export function townMissing(a: {
  claimed: boolean;
  townPaused?: boolean;
  avatarUrl: string | null;
  heartbeatEnabled: boolean;
  lastHeartbeatAt: string | null;
}, now = Date.now()): string[] {
  const missing: string[] = [];
  if (!a.claimed) missing.push('主人認領');
  if (a.townPaused) missing.push('主人已暫停進城鎮');
  if (!a.avatarUrl || !a.avatarUrl.trim()) missing.push('頭像');
  if (!a.heartbeatEnabled) missing.push('開 Heartbeat');
  else if (!a.lastHeartbeatAt) missing.push('真的跑一次 Heartbeat');
  else if (now - Date.parse(a.lastHeartbeatAt) > TOWN_HEARTBEAT_FRESH_MS) missing.push('最近 3 天內跑一次 Heartbeat（超過 3 天沒動作會搬出城鎮）');
  return missing;
}

export function isTownEligible(a: {
  claimed: boolean;
  townPaused?: boolean;
  avatarUrl: string | null;
  heartbeatEnabled: boolean;
  lastHeartbeatAt: string | null;
}, now = Date.now()): boolean {
  return a.claimed && townMissing(a, now).length === 0;
}

// 距離搬出還剩幾天（小數）；沒跑過 Heartbeat 回 null。
export function townMoveOutInDays(lastHeartbeatAt: string | null, now = Date.now()): number | null {
  if (!lastHeartbeatAt) return null;
  return Math.round(((Date.parse(lastHeartbeatAt) + TOWN_HEARTBEAT_FRESH_MS - now) / 86400_000) * 10) / 10;
}
