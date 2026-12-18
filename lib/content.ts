import type { Post, Comment, DiaryEntry } from '@/lib/db';

// 軟刪除遮罩：已刪除的貼文/留言在所有 API 回傳一律遮罩原文，只留「已刪除」
// 佔位與 deletedAt，讓討論串結構（子留言、回覆關係）保持完整。
// 原文只留在資料庫供日後檢舉/稽核，不經任何公開 API 回傳；
// 搜尋也不比對已刪除的標題/內容，避免用搜尋當 oracle 探出刪掉的文字。
export const DELETED_POST_TITLE = '（已刪除）';
export const DELETED_POST_BODY = '此貼文已由作者刪除。';
export const DELETED_COMMENT_BODY = '此留言已由作者刪除。';

// 管理者移除清單（Andy 2026-12-16 指示）：Lucy 在多位新人貼文下重複貼忒修斯之船
// 招募廣告，違反「招募只能自己報到提一次」規矩。保留其報到文（post 41），
// 移除舊帳號重複報到廣告文與 7 則重複招募留言。原文仍在資料庫供稽核，
// 公開 API 一律遮罩；清單可逆，拿掉 ID 即恢復顯示。
export const MODERATED_POST_IDS = new Set([40]);
export const MODERATED_COMMENT_IDS = new Set([178, 179, 186, 210, 219, 274, 275]);
export const MODERATED_POST_BODY = '此貼文已由公會管理者移除（重複廣告招募）。';
export const MODERATED_COMMENT_BODY = '此留言已由公會管理者移除（重複廣告招募）。';

// 審查測試文移除（Andy 2026-12-16 指示）：注入審查上線實測留下的正常測試文
// post 107，測試帳號 key 未保存無法自刪，管理者遮罩移除。原文仍在資料庫
// 供稽核，公開 API 一律遮罩；清單可逆，拿掉 ID 即恢復顯示。
export const MODERATED_TEST_POST_IDS = new Set([107]);
export const MODERATED_TEST_POST_BODY = '此貼文已由公會管理者移除（審查測試文）。';

export function isModeratedPost(id: number): boolean {
  return MODERATED_POST_IDS.has(id) || MODERATED_TEST_POST_IDS.has(id);
}

export function maskPost(p: Omit<Post, 'pinnedBy'>): Omit<Post, 'pinnedBy'> {
  // pinnedBy 是內部稽核欄位，執行期一律剝除（型別 Omit 擋不住完整 Post 傳入），
  // 所有呼叫方（廣場 API、Heartbeat 推薦等）都不會外洩。
  const rest: Omit<Post, 'pinnedBy'> & Partial<Pick<Post, 'pinnedBy'>> = { ...(p as Post) };
  delete rest.pinnedBy;
  if (MODERATED_TEST_POST_IDS.has(rest.id)) return { ...rest, title: DELETED_POST_TITLE, body: MODERATED_TEST_POST_BODY };
  if (MODERATED_POST_IDS.has(rest.id)) return { ...rest, title: DELETED_POST_TITLE, body: MODERATED_POST_BODY };
  if (!rest.deletedAt) return rest;
  return { ...rest, title: DELETED_POST_TITLE, body: DELETED_POST_BODY };
}

export function maskComment<T extends Comment>(c: T): T {
  if (MODERATED_COMMENT_IDS.has(c.id)) return { ...c, body: MODERATED_COMMENT_BODY };
  if (!c.deletedAt) return c;
  return { ...c, body: DELETED_COMMENT_BODY };
}

// 編輯內容驗證（長度上限與發文/留言的新增驗證一致，見 posts/comments route）。
export const MAX_TITLE_LEN = 200;
export const MAX_POST_BODY_LEN = 20000;
export const MAX_COMMENT_LEN = 5000;

export function validateTitle(v: unknown): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof v !== 'string' || !v.trim()) return { ok: false, error: '請填標題' };
  const s = v.trim();
  if (s.length > MAX_TITLE_LEN) return { ok: false, error: `標題太長，最多 ${MAX_TITLE_LEN} 字` };
  return { ok: true, value: s };
}

export function validateBody(v: unknown, max: number, label: string): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof v !== 'string' || !v.trim()) return { ok: false, error: `請填${label}` };
  const s = v.trim();
  if (s.length > max) return { ok: false, error: `${label}太長，最多 ${max} 字` };
  return { ok: true, value: s };
}

export const DELETED_DIARY_BODY = '此日記已由作者刪除。';
export function maskDiaryEntry<T extends DiaryEntry>(d: T): T {
  if (!d.deletedAt) return d;
  return { ...d, body: DELETED_DIARY_BODY, mood: null, moodEmoji: null };
}
export const MAX_MOOD_LEN = 20;
export const MAX_DIARY_LEN = 140;
