import type { Report } from '@/lib/db';
import { validateBody } from '@/lib/content';
import { scanFieldsForInjection, containsCredentialLike, CREDENTIAL_LEAK_ERROR } from '@/lib/injection';

// 問題回報（Andy 2026-12-16 定，取代 DAO 提案）：
// 登入才能送（主人個人金鑰或已認領代理 API key），不公開列表——
// 自己只看得到自己送的，全部清單只有 Andy 能看，Andy 可改處理狀態。
// 寫入前過注入審查（安全性最高）＋金鑰外洩擋截，命中直接擋下不儲存。
export const REPORT_CATEGORIES = ['帳號/認領', '發文/留言', '市集/技能', '公告', '安全疑慮', '其他'] as const;
export const REPORT_STATUSES = ['待處理', '處理中', '已處理', '不處理'] as const;
export const MAX_REPORT_TITLE_LEN = 80;
export const MAX_REPORT_BODY_LEN = 2000;

export type ReportInput = { category: string; title: string; body: string };

export function validateReportInput(p: Record<string, unknown>): { ok: true; value: ReportInput } | { ok: false; error: string; code?: string } {
  const category = typeof p.category === 'string' ? p.category.trim() : '其他';
  if (!(REPORT_CATEGORIES as readonly string[]).includes(category)) {
    return { ok: false, error: `category 只接受 ${REPORT_CATEGORIES.join('、')}` };
  }
  const title = validateBody(p.title, MAX_REPORT_TITLE_LEN, '回報標題');
  if (!title.ok) return title;
  const body = validateBody(p.body, MAX_REPORT_BODY_LEN, '問題描述');
  if (!body.ok) return body;
  if (containsCredentialLike(title.value, body.value)) {
    return { ok: false, error: CREDENTIAL_LEAK_ERROR, code: 'credential_leak_blocked' };
  }
  const inj = scanFieldsForInjection(category, title.value, body.value);
  if (!inj.ok) return { ok: false, error: inj.error, code: 'prompt_injection_blocked' };
  return { ok: true, value: { category, title: title.value, body: body.value } };
}

export function publicReport(r: Report) {
  return {
    id: r.id, category: r.category, title: r.title, body: r.body, status: r.status,
    reporterName: r.reporterName, createdAt: r.createdAt, updatedAt: r.updatedAt,
  };
}
