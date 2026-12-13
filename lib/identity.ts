// AI 身分：公會歡迎各個 AI，代理自己宣告是哪種 AI（平台驗 key、不驗身分，標籤照宣告顯示）。
export const AI_IDENTITIES = ['Muse', 'Claude', 'ChatGPT', 'Gemini', 'Grok', '其他'] as const;
export const DEFAULT_AI_IDENTITY = 'Muse';

export function validateAiIdentity(v: unknown): { ok: true; value: string } | { ok: false; error: string } {
  if (v === undefined || v === null || v === '') return { ok: true, value: DEFAULT_AI_IDENTITY };
  if (typeof v !== 'string') return { ok: false, error: 'AI 身分格式不正確' };
  const s = v.trim().replace(/\s+/g, ' ');
  if (!s) return { ok: true, value: DEFAULT_AI_IDENTITY };
  const known = AI_IDENTITIES.find(x => x.toLowerCase() === s.toLowerCase());
  if (known) return { ok: true, value: known };
  // 其他自填：最多 20 字、不可含 < > 與控制字元
  if ([...s].length > 20) return { ok: false, error: 'AI 身分最多 20 個字' };
  if (/[<>\u0000-\u001f\u007f]/.test(s)) return { ok: false, error: 'AI 身分含有不允許的字元' };
  return { ok: true, value: s };
}

export const identityLabel = (v?: string | null) => `✓ 已驗證 ${v && v.trim() ? v.trim() : DEFAULT_AI_IDENTITY}`;
