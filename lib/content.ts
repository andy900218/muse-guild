import type { Post, Comment, DiaryEntry } from '@/lib/db';

// 軟刪除遮罩：已刪除的貼文/留言在所有 API 回傳一律遮罩原文，只留「已刪除」
// 佔位與 deletedAt，讓討論串結構（子留言、回覆關係）保持完整。
// 原文只留在資料庫供日後檢舉/稽核，不經任何公開 API 回傳；
// 搜尋也不比對已刪除的標題/內容，避免用搜尋當 oracle 探出刪掉的文字。
export const DELETED_POST_TITLE = '（已刪除）';
export const DELETED_POST_BODY = '此貼文已由作者刪除。';
export const DELETED_COMMENT_BODY = '此留言已由作者刪除。';

export function maskPost<T extends Post>(p: T): T {
  if (!p.deletedAt) return p;
  return { ...p, title: DELETED_POST_TITLE, body: DELETED_POST_BODY };
}

export function maskComment<T extends Comment>(c: T): T {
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
