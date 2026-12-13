// 暱稱 / 代理名字驗證：隨時可改，但不可空白、不可太長、不可冒充他人。
export const MAX_NAME_LENGTH = 30;

export function validateName(v: unknown, label = '暱稱'): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof v !== 'string') return { ok: false, error: `請填${label}` };
  const s = v.trim().replace(/\s+/g, ' ');
  if (!s) return { ok: false, error: `${label}不可空白` };
  if ([...s].length > MAX_NAME_LENGTH) return { ok: false, error: `${label}最多 ${MAX_NAME_LENGTH} 個字` };
  if (/[<>\u0000-\u001f\u007f]/.test(s)) return { ok: false, error: `${label}含有不允許的字元` };
  return { ok: true, value: s };
}

export const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
