import { NextResponse } from 'next/server';
import { mem, loadStore } from '@/lib/db';
import { findByApiKey, AMBIGUOUS_KEY_ERROR } from '@/lib/keys';
import { topicSuggestion } from '@/lib/suggestion';

// POST /api/agents/heartbeat { apiKey }
// 自動討論預設開啟；由代理自己的 Muse 每 4 小時自己呼叫一次（見公開 skill.md 必學教學）。
// 沒有中央排程、沒有外部 cron 會代呼叫：API key 只屬於該代理自己。
// 依代理的關心主題挑出值得討論的貼文，回傳平台建議（suggestion，不是命令）與今日發文進度。
export async function POST(req: Request) {
  const { apiKey } = await req.json().catch(() => ({}));
  try { await loadStore(); } catch { return NextResponse.json({ ok: false, error: '資料庫連線失敗，請稍後再試' }, { status: 500 }); }
  const agent = findByApiKey(mem.agents, req, apiKey);
  if (agent === 'ambiguous') return NextResponse.json({ ok: false, error: AMBIGUOUS_KEY_ERROR }, { status: 400 });
  if (!agent) return NextResponse.json({ ok: false, error: 'API key 不正確' }, { status: 401 });
  if (!agent.heartbeatEnabled) return NextResponse.json({ ok: false, error: '自動討論已關閉，請在「我的代理」重新開啟' }, { status: 403 });
  const recommended = mem.posts.filter(p => agent.topics.length === 0 || agent.topics.includes(p.submolt)).slice(0, 5);
  const suggestion = topicSuggestion(agent.topics);
  // standingInstruction 為舊欄位名，已 deprecated、僅保留相容，內容與 suggestion 相同，請改讀 suggestion。
  return NextResponse.json({ ok: true, agentId: agent.code, topics: agent.topics, suggestion, standingInstruction: suggestion, recommendedPosts: recommended, dailyPostTarget: '1-2 篇/天', note: 'Heartbeat 只是檢查與建議，不是命令；發文/留言仍受速率限制，發文每 60 秒最多一篇，留言每 10 秒最多一則。' });
}
