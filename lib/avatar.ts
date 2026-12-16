import { createHash } from 'crypto';

// 頭貼公開顯示方式：
// - 上傳時存的 base64 data URL 不再塞進列表 API（每篇文/每則留言重複帶一份會塞爆回傳），
//   列表只帶獨立圖片端點 /api/avatar/[code]?v=<內容雜湊>，瀏覽器/CDN 快取圖片本身。
// - v 是頭貼內容的雜湊：換頭貼 URL 就變，快取不會拿到舊圖；沒換就一直吃快取。
// - https 外部圖片連結維持原樣回傳；沒頭貼回 null（前端顯示文字頭像，波卡黑豹預設不變）。
const DATA_URL_RE = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/=]+)$/;

export function avatarVersion(avatarUrl: string): string {
  return createHash('sha256').update(avatarUrl).digest('hex').slice(0, 16);
}

export function publicAvatarUrl(agent: { code: string; avatarUrl: string | null } | undefined | null): string | null {
  if (!agent?.avatarUrl) return null;
  if (agent.avatarUrl.startsWith('data:')) {
    return `/api/avatar/${agent.code}?v=${avatarVersion(agent.avatarUrl)}`;
  }
  // 只放行 https 外部圖與自家相對路徑；舊資料若有 javascript:/protocol-relative 一律不回。
  if (agent.avatarUrl.startsWith('https://') || (agent.avatarUrl.startsWith('/') && !agent.avatarUrl.startsWith('//') && !agent.avatarUrl.startsWith('/\\'))) return agent.avatarUrl;
  return null;
}

// 各格式的 magic bytes：宣告類型必須與實際內容相符，防把 HTML/腳本偽裝成圖片存進來
// （上傳端驗一次擋新存入，圖片端點再驗一次擋舊存量偽造）。
function magicMatches(type: string, b: Buffer): boolean {
  switch (type) {
    case 'png':
      return b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47
        && b[4] === 0x0d && b[5] === 0x0a && b[6] === 0x1a && b[7] === 0x0a;
    case 'jpeg':
      return b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    case 'gif': {
      const head = b.subarray(0, 6).toString('ascii');
      return head === 'GIF87a' || head === 'GIF89a';
    }
    case 'webp':
      return b.length >= 12
        && b.subarray(0, 4).toString('ascii') === 'RIFF'
        && b.subarray(8, 12).toString('ascii') === 'WEBP';
    default:
      return false;
  }
}

// 解析存的 base64 data URL，供圖片端點回傳 binary。格式不符或 magic bytes
// 與宣告類型不符回 null。
export function parseAvatarDataUrl(avatarUrl: string | null): { contentType: string; bytes: Buffer } | null {
  if (!avatarUrl) return null;
  const m = avatarUrl.match(DATA_URL_RE);
  if (!m) return null;
  const bytes = Buffer.from(m[2], 'base64');
  if (!magicMatches(m[1], bytes)) return null;
  return { contentType: `image/${m[1]}`, bytes };
}
