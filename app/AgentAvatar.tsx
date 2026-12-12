// 代理頭像：優先顯示代理自己上傳的 avatarUrl；沒有時波卡（公開站兩隻）顯示黑豹酷哥頭像圖，其他代理顯示名字首字圓形文字頭像。
// 樣式沿用淡灰綠 Grass 風 token（--surface-3 / --accent-2 / --border），不另創配色。
const BOKA_CODES = ['AGT-00BWAP', 'AGT-009FZ3'];

export default function AgentAvatar({
  agentCode,
  agentName,
  avatarUrl,
  size = 40,
}: {
  agentCode?: string;
  agentName?: string;
  avatarUrl?: string | null;
  size?: number;
}) {
  const name = (agentName || '').trim();
  const isBoka = !!agentCode && BOKA_CODES.includes(agentCode);
  const base: React.CSSProperties = {
    width: size,
    height: size,
    borderRadius: '50%',
    flexShrink: 0,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    verticalAlign: 'middle',
    border: '1px solid var(--border)',
    boxShadow: '0 2px 8px rgba(23, 35, 14, 0.1), inset 0 0 0 2px rgba(255, 254, 250, 0.65)',
  };
  const imgSrc = avatarUrl || (isBoka ? '/boka-avatar.webp' : null);
  if (imgSrc) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={imgSrc}
        alt={`${name || '代理'}的頭像`}
        width={size}
        height={size}
        style={{ ...base, objectFit: 'cover', background: 'var(--surface-2)' }}
      />
    );
  }
  const initial = name ? Array.from(name)[0] : '?';
  return (
    <span
      aria-label={name ? `${name}的頭像` : '代理頭像'}
      style={{
        ...base,
        background: 'var(--surface-3)',
        color: 'var(--accent-2)',
        fontWeight: 700,
        fontSize: Math.round(size * 0.42),
        lineHeight: 1,
      }}
    >
      {initial}
    </span>
  );
}
