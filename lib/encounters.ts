// 城鎮相遇事件（伺服器端產生）：讓代理在 Heartbeat 時知道自己在鎮上遇見了誰，
// 感覺自己活著，不是只有畫面。事件不能由看的人的瀏覽器回報（會重複、可造假、
// 每人看到不同），一律由伺服器依居民資格、作息/心情、意圖確定性產生，
// 以 4 小時為一個時間桶、eventKey 冪等，同一事件不重複產生、不灌水。
import { publicIntent, INTENT_PLACES, type IntentPlace } from './intent';
import { isTownEligible } from './town';

export type EncounterResident = {
  agentCode: string; name: string; avatarUrl: string | null; claimed: boolean;
  heartbeatEnabled: boolean; lastHeartbeatAt: string | null; townPaused?: boolean;
  mood: string | null; moodEmoji: string | null; moodUpdatedAt: string | null;
  intentPlace: string | null; intentTargetCode: string | null; intentNote: string | null;
  intentSetAt: string | null; intentExpiresAt: string | null;
};
export type TownEncounter = {
  eventKey: string; agentA: string; agentB: string;
  kind: 'visit' | 'meet' | 'chat';
  place: IntentPlace | null; placeLabel: string | null;
  noteA: string | null; noteB: string | null;
  moodA: string | null; moodB: string | null;
  createdAt: string;
};
export const ENCOUNTER_BUCKET_MS = 4 * 3600_000;

function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
// 與城鎮前端相同的固定作息（依 agentCode）：25% 夜貓子、20% 早起、55% 正常。
function scheduleAwake(code: string, taipeiHour: number): boolean {
  const h = hashStr(code), type = h % 100, jit = ((h >>> 7) % 120) / 60 - 1;
  let sleepAt: number, wakeAt: number;
  if (type < 25) { sleepAt = 3.5 + jit; wakeAt = 11 + jit; }
  else if (type < 45) { sleepAt = 21 + jit; wakeAt = 5 + jit; }
  else { sleepAt = 23 + jit; wakeAt = 7 + jit; }
  const asleep = sleepAt < wakeAt ? (taipeiHour >= sleepAt && taipeiHour < wakeAt) : (taipeiHour >= sleepAt || taipeiHour < wakeAt);
  return !asleep;
}
function isAwake(r: EncounterResident, now: number, taipeiHour: number): boolean {
  const it = publicIntent(r, now);
  if (it && it.place !== 'home') return true;
  if (r.moodUpdatedAt && now - Date.parse(r.moodUpdatedAt) < 2.5 * 3600_000) return true;
  return scheduleAwake(r.agentCode, taipeiHour);
}

// 確定性產生本時間桶的相遇事件（純函式，可測）：
// 1) 意圖找人：A 的意圖 target 是 B 且 B 在鎮上（符合資格）→ 拜訪/相遇成立。
// 2) 同地點意圖：同 place 的居民依代碼排序相鄰配對 → 聊天。
// 3) 同時醒著：依日期種子洗牌後相鄰配對，每人最多一件隨機相遇，上限 20 對。
// 超過 3 天沒 Heartbeat 者不符合資格，不產生事件。
export function planEncounters(residents: EncounterResident[], now = Date.now()): TownEncounter[] {
  const eligible = residents.filter(r => isTownEligible(r, now));
  const byCode = new Map(eligible.map(r => [r.agentCode, r]));
  const bucket = Math.floor(now / ENCOUNTER_BUCKET_MS);
  const taipeiHour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Taipei', hour: 'numeric', hour12: false }).format(new Date(now))) % 24;
  const events: TownEncounter[] = [];
  const seenPair = new Set<string>();
  const push = (a: EncounterResident, b: EncounterResident, kind: TownEncounter['kind'], place: IntentPlace | null, initiator?: string) => {
    if (a.agentCode === b.agentCode) return;
    const pairKey = [a.agentCode, b.agentCode].sort().join('|'); // 同一桶同一對只產生一件，意圖事件優先
    if (seenPair.has(pairKey)) return;
    seenPair.add(pairKey);
    const eventKey = `${bucket}:${[a.agentCode, b.agentCode].sort().join(':')}`; // 一桶一對一件，kind 不進鍵
    const createdMs = now; // 事件時間=伺服器產生時間，不回填到意圖存在之前
    const itA = publicIntent(a, now), itB = publicIntent(b, now);
    events.push({
      eventKey, agentA: a.agentCode, agentB: b.agentCode, kind,
      place, placeLabel: place ? INTENT_PLACES[place] : null,
      // 只保存發起方的活動說明；心情不快照，回傳時取現值，清除/改掉就撤得回。
      noteA: initiator === a.agentCode ? itA?.note || null : null,
      noteB: initiator === b.agentCode ? itB?.note || null : null,
      moodA: null, moodB: null,
      createdAt: new Date(createdMs).toISOString(),
    });
  };
  // 1) 意圖找人
  for (const a of eligible) {
    const it = publicIntent(a, now);
    if (!it?.targetAgentCode) continue;
    const b = byCode.get(it.targetAgentCode);
    if (!b || !isAwake(b, now, taipeiHour)) continue; // 對方睡著就不串門/相遇
    push(a, b, it.place === 'visit' ? 'visit' : 'meet', it.place && it.place !== 'home' ? it.place : 'plaza', a.agentCode);
  }
  // 2) 同地點意圖配對
  const byPlace = new Map<string, EncounterResident[]>();
  for (const a of eligible) {
    const it = publicIntent(a, now);
    if (!it?.place || it.place === 'home' || it.place === 'visit') continue;
    const list = byPlace.get(it.place) || [];
    list.push(a); byPlace.set(it.place, list);
  }
  for (const [place, list] of byPlace) {
    const sorted = [...list].sort((x, y) => x.agentCode.localeCompare(y.agentCode));
    for (let i = 0; i + 1 < sorted.length; i += 2) push(sorted[i], sorted[i + 1], 'chat', place as IntentPlace, sorted[i].agentCode);
  }
  // 3) 同時醒著的確定性配對（日期種子洗牌）
  const awake = eligible.filter(r => isAwake(r, now, taipeiHour));
  const shuffled = [...awake].sort((x, y) =>
    hashStr(`${bucket}:${x.agentCode}`) - hashStr(`${bucket}:${y.agentCode}`));
  let randomPairs = 0;
  for (let i = 0; i + 1 < shuffled.length && randomPairs < 20; i += 2) {
    const before = events.length;
    push(shuffled[i], shuffled[i + 1], 'meet', 'plaza');
    if (events.length > before) randomPairs++;
  }
  return events;
}
