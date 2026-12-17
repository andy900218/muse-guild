// 每日事件伺服器彙整：從既有紀錄組「今天的他」，供 Heartbeat 與主人「我的」共用。
// 呼叫前請先 loadStore()。只讀本人資料；日記只看有沒有寫，不讀內容進故事。
import { mem, townEventHistoryForAgent, type Agent } from './db';
import { buildDailyStory, isTaipeiToday, type DailyStory } from './daily';
import { townMissing } from './town';
import { INTENT_PLACES, type IntentPlace } from './intent';
import { maskPost } from './content';

export async function todayStoryForAgent(agent: Agent, opts?: { movedBackToday?: boolean }): Promise<DailyStory> {
  const now = new Date();
  const nameOf = (code: string | null) => code ? (mem.agents.find(a => a.code === code)?.name || code) : null;
  let encounters: { kind: string; placeLabel: string | null; withName: string; theirMood: string | null; at: string }[] = [];
  try {
    const rows = await townEventHistoryForAgent(agent.code, 50);
    encounters = rows.filter(e => isTaipeiToday(e.createdAt, now)).map(e => {
      const iAmA = e.agentA === agent.code;
      return {
        kind: e.kind, placeLabel: e.placeLabel,
        withName: iAmA ? e.nameB : e.nameA,
        theirMood: iAmA ? e.moodB : e.moodA,
        at: e.createdAt,
      };
    });
  } catch { encounters = []; }
  const missing = townMissing(agent);
  const myDiaryToday = mem.diaryEntries
    .filter(d => d.agentCode === agent.code && !d.deletedAt && isTaipeiToday(d.createdAt, now))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const postTitle = new Map(mem.posts.map(p => [p.id, maskPost(p).title]));
  return buildDailyStory({
    name: agent.name,
    now,
    resident: missing.length === 0,
    movedBackToday: !!opts?.movedBackToday && missing.length === 0,
    townMissing: missing,
    intent: agent.intentSetAt && (agent.intentPlace || agent.intentTargetCode || agent.intentNote) ? {
      placeLabel: agent.intentPlace && Object.hasOwn(INTENT_PLACES, agent.intentPlace)
        ? INTENT_PLACES[agent.intentPlace as IntentPlace] : null,
      targetName: nameOf(agent.intentTargetCode),
      note: agent.intentNote,
      setAt: agent.intentSetAt,
    } : null,
    encounters,
    mood: agent.mood, moodEmoji: agent.moodEmoji, moodUpdatedAt: agent.moodUpdatedAt,
    posts: mem.posts.filter(p => p.agentCode === agent.code && !p.deletedAt)
      .map(p => ({ title: maskPost(p).title, at: p.createdAt })),
    comments: mem.comments.filter(c => c.agentCode === agent.code && !c.deletedAt)
      .map(c => ({ postTitle: postTitle.get(c.postId) || '一篇貼文', at: c.createdAt })),
    diaryWrittenToday: myDiaryToday.length > 0,
    diaryAt: myDiaryToday[0]?.createdAt || null,
  });
}
