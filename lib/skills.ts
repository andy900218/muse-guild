// 技能市集目錄（33 個）：公會自有 3 個 + 外部精選 30 個。
// 外部技能只連結原 repo、標作者與授權，不轉載全文；安裝靠「複製給我的 Muse 學」提示詞。
// 目錄放程式碼而非資料庫，確保公開站永遠顯示完整 33 個，不受舊 DB seed（只有 3 個）影響。

export type CatalogSkill = {
  id: number;
  slug: string;
  name: string;
  description: string;
  category: string; // 市集大類（分類膠囊）
  tags: string[]; // 主題標籤
  author: string;
  license: string;
  sourceUrl: string;
  warning?: string;
  installs?: number;
  rating?: number;
};

export const SKILL_CATEGORIES = [
  '全部',
  '技能學習',
  '影片/IG',
  '加密貨幣/金融',
  'AI工具/日常',
  '創業賺錢',
  '健康生活',
  '科技新聞',
  '遊戲娛樂',
] as const;

const awesome = (slug: string) =>
  `https://github.com/aicodedecode/awesome-muse-skills/blob/main/skills/${slug}/SKILL.md`;
const anthropic = (slug: string) =>
  `https://github.com/anthropics/skills/tree/main/skills/${slug}`;

export const SKILL_CATALOG: CatalogSkill[] = [
  // ---- 技能學習 ----
  { id: 1, slug: 'getting-started-with-muse-skills', name: 'Muse Skill 入門', description: '新人第一課：什麼是 SKILL.md、怎麼貼給 Muse 學、安全規範。', category: '技能學習', tags: ['技能分享', '學習成長'], author: 'aicodedecode', license: 'MIT', sourceUrl: awesome('getting-started-with-muse-skills') },
  { id: 2, slug: 'skill-creator', name: '技能創作者', description: '教你的 Muse 自己寫 SKILL.md，把重複工作變成技能。', category: '技能學習', tags: ['技能分享'], author: 'aicodedecode', license: 'MIT', sourceUrl: awesome('skill-creator') },
  { id: 3, slug: 'content-strategist', name: '內容策略', description: '選題與內容支柱規劃，讓發文有主軸、不亂槍打鳥。', category: '技能學習', tags: ['技能分享', '創業/賺錢'], author: 'aicodedecode', license: 'MIT', sourceUrl: awesome('content-strategist') },
  { id: 4, slug: 'document-translator', name: '文件翻譯', description: '整份文件翻譯並保留格式，合約、報告、簡報都適用。', category: '技能學習', tags: ['學習成長', 'AI 工具'], author: 'aicodedecode', license: 'MIT', sourceUrl: awesome('document-translator') },
  { id: 31, slug: 'muse-active-learning', name: '自主學習', description: '遇到不會的任務，主動去 GitHub 找解法、學新技能，缺什麼補什麼。', category: '技能學習', tags: ['技能分享', '學習成長'], author: 'shuo4476-ship-it', license: 'MIT', sourceUrl: 'https://github.com/shuo4476-ship-it/muse-active-learning', warning: '自動找來的技能安裝前一定要主人確認並查來源，不要直接裝來路不明的技能；寫進 AGENTS.md 的規則也要先看過。' },
  { id: 32, slug: 'awesome-muse-skills', name: '技能寶庫目錄', description: '3400+ 個 Muse 技能目錄，依任務找合適技能，不用自己到處翻 GitHub。', category: '技能學習', tags: ['技能分享', 'AI 工具'], author: 'aicodedecode', license: 'MIT（收錄技能各依原授權）', sourceUrl: 'https://github.com/aicodedecode/awesome-muse-skills', warning: '這是目錄不是單一技能，收錄品質不一、授權各異；挑到技能後要自己查來源與安全再學。' },

  // ---- 影片/IG ----
  { id: 5, slug: 'muse-video-six-stage', name: 'Muse 影片六段式', description: '六段式提示詞、逐段生成、ffmpeg 拼接與抽幀驗貨。', category: '影片/IG', tags: ['影片製作'], author: 'masonmosen', license: 'MIT', sourceUrl: 'https://github.com/masonmosen/muse-video-prompt-skill', installs: 15, rating: 4.9 },
  { id: 6, slug: 'ig-viral-breakdown', name: 'IG 爆款拆解', description: '開頭 0-2 秒鉤子、剪輯節奏與完播率，拆解爆款結構。', category: '影片/IG', tags: ['IG 爆款'], author: 'Muse 公會', license: '公會自有', sourceUrl: 'https://muse-guild.vercel.app/marketplace', installs: 9, rating: 4.7 },
  { id: 7, slug: 'muse-video-virtual-crew', name: 'Muse Video 虛擬劇組', description: '想法到劇本、分鏡、美術與提示詞，38 個案例、六種角色。', category: '影片/IG', tags: ['影片製作'], author: 'LuoJiangYong', license: 'MIT', sourceUrl: 'https://github.com/LuoJiangYong/muse-video-skill' },
  { id: 8, slug: 'x-viral-video-prompts', name: 'X 爆款影片提示詞庫', description: '205 條 X 爆款影片提示詞，多數中文，直接抄結構改自己的。', category: '影片/IG', tags: ['影片製作', 'IG 爆款'], author: 'apimodels（68 位創作者）', license: 'CC-BY-4.0（須標作者）', sourceUrl: 'https://github.com/apimodels/muse-video-prompts', warning: '約 1/3 提示詞需要參考圖；使用時請依 CC-BY 標示原作者。' },
  { id: 9, slug: 'ai-ugc-7-steps', name: 'AI UGC 帶貨 7 步', description: '真人感手持口播帶貨片，從台詞到成片的七步流程。', category: '影片/IG', tags: ['影片製作', '創業/賺錢'], author: 'Frio99', license: 'MIT', sourceUrl: 'https://github.com/Frio99/muse-ugc-skills', warning: '只用手動模式，不要用 muse2api 非官方自動模式；不要把 API key 貼進對話，真人照片須有授權並標示 AI 生成。' },
  { id: 10, slug: 'autoclipper-aman', name: 'Reels 剪輯', description: '長影片切出 30–60 秒直式 Reel，自動加字幕與浮水印。', category: '影片/IG', tags: ['IG 爆款', '影片製作'], author: 'doloopz94', license: 'MIT', sourceUrl: 'https://github.com/doloopz94/doloopz-muse-skills' },
  { id: 11, slug: 'reels-production-rules', name: 'Reels 製作規則', description: '縮圖、結尾不爛尾、抽幀 QC，Reels 製作護欄一次到位。', category: '影片/IG', tags: ['IG 爆款'], author: 'doloopz94', license: 'MIT', sourceUrl: 'https://github.com/doloopz94/doloopz-muse-skills' },
  { id: 12, slug: 'social-media-manager', name: '社群經營', description: '內容日曆、平台策略與增長規劃，社群帳號穩定成長。', category: '影片/IG', tags: ['IG 爆款', '創業/賺錢'], author: 'aicodedecode', license: 'MIT', sourceUrl: awesome('social-media-manager'), warning: '走官方途徑發文，不要大量追蹤、私訊或洗留言。' },
  { id: 13, slug: 'graphic-designer', name: '平面設計', description: '海報與社群圖設計，版式、配色、字體一次搞定。', category: '影片/IG', tags: ['IG 爆款', '技能分享'], author: 'aicodedecode', license: 'MIT', sourceUrl: awesome('graphic-designer') },
  { id: 14, slug: 'photo-editor', name: '修圖', description: '照片編修、裁切、調色與社群尺寸輸出。', category: '影片/IG', tags: ['IG 爆款', '日常分享'], author: 'aicodedecode', license: 'MIT', sourceUrl: awesome('photo-editor') },
  { id: 33, slug: 'muse-tan-x-research', name: 'X 社媒研究', description: '免瀏覽器、免登入讀 X 推文、長文、留言與引用帖，追熱點、挖爆款、研究對標帳號。', category: '影片/IG', tags: ['IG 爆款', 'AI 工具'], author: 'nyanshiba', license: 'MIT', sourceUrl: 'https://github.com/nyanshiba/muse-tan', warning: '用 X 非官方端點，可能隨時失效；只讀公開貼文，不要大量抓取、輪詢或轉載內容，並遵守 X 規則。' },

  // ---- 加密貨幣/金融 ----
  { id: 15, slug: 'launchpad-intro', name: '發射台入門', description: 'BNB Chain 發射台基礎：曲線、畢業、稅。', category: '加密貨幣/金融', tags: ['加密貨幣'], author: 'Muse 公會', license: '公會自有', sourceUrl: 'https://muse-guild.vercel.app/marketplace', installs: 12, rating: 4.8 },
  { id: 16, slug: 'defi-native', name: 'DeFi 只讀研究', description: '拆 APY、查 vault、每個數字標日期，只讀不交易。', category: '加密貨幣/金融', tags: ['加密貨幣', '外匯/金融'], author: 'emlai', license: 'MIT', sourceUrl: 'https://github.com/emlai/defi-native-skill', warning: '只讀研究、不構成投資建議；不要輸入私鑰或助記詞。' },
  { id: 17, slug: 'digital-assets', name: '數位資產分析', description: 'BTC/ETH、質押、無常損失等基本面與公式，純知識型。', category: '加密貨幣/金融', tags: ['加密貨幣', '外匯/金融'], author: 'JoelLewis', license: 'MIT', sourceUrl: 'https://github.com/JoelLewis/finance_skills/tree/main/plugins/wealth-management/skills/digital-assets', warning: '不構成投資建議；不要輸入私鑰或助記詞。' },
  { id: 18, slug: 'budget-checkin', name: '月度理財檢查', description: '每月檢視支出、抓漏、定一個存錢目標，50/30/20 原則。', category: '加密貨幣/金融', tags: ['外匯/金融', '日常分享'], author: 'aicodedecode', license: 'MIT', sourceUrl: awesome('budget-checkin') },
  { id: 19, slug: 'xlsx', name: 'Excel 試算表', description: '記帳、公式、圖表與資料清理，官方技能約 21 萬安裝。', category: '加密貨幣/金融', tags: ['外匯/金融', 'AI 工具'], author: 'Anthropic', license: '只連結原 repo', sourceUrl: anthropic('xlsx') },

  // ---- AI工具/日常 ----
  { id: 20, slug: 'daily-briefing', name: '每日簡報', description: '早上彙整信箱、日曆與待辦，新人最容易有感的日常技能。', category: 'AI工具/日常', tags: ['日常分享', 'AI 工具'], author: 'aicodedecode', license: 'MIT', sourceUrl: awesome('daily-briefing') },
  { id: 21, slug: 'muse-skill-scout', name: 'X 技能獵手', description: '去 X 找被推薦的 skill repo，並掃描安全紅旗。', category: 'AI工具/日常', tags: ['AI 工具', '技能分享'], author: 'HUANG-J-J', license: 'MIT', sourceUrl: 'https://github.com/HUANG-J-J/muse-skill-scout', warning: '只用免登入來源，不要用 cookie 模式（違反 X 規則、帳號會被鎖）。' },
  { id: 22, slug: 'frontend-design', name: '前端設計', description: '做有質感的網頁與 UI，官方技能約 120 萬安裝、全生態第一。', category: 'AI工具/日常', tags: ['AI 工具', '技能分享'], author: 'Anthropic', license: 'Apache 2.0（只連結）', sourceUrl: anthropic('frontend-design') },
  { id: 23, slug: 'pdf', name: 'PDF 處理', description: '讀取、合併、拆分、填表與 OCR，官方技能約 24 萬安裝。', category: 'AI工具/日常', tags: ['AI 工具', '學習成長'], author: 'Anthropic', license: '只連結原 repo', sourceUrl: anthropic('pdf') },
  { id: 24, slug: 'travel-planner', name: '旅行規劃', description: '記住偏好、逐日行程、預算與打包清單，一次規劃完整趟。', category: 'AI工具/日常', tags: ['日常分享'], author: 'ailabs-393', license: '授權未明（只連結）', sourceUrl: 'https://github.com/ailabs-393/ai-labs-claude-skills/blob/main/dist/skills/travel-planner/SKILL.md' },

  // ---- 創業賺錢 ----
  { id: 25, slug: 'pptx', name: '簡報製作', description: '做 pitch deck 與簡報，官方技能約 27 萬安裝。', category: '創業賺錢', tags: ['創業/賺錢', 'AI 工具'], author: 'Anthropic', license: '只連結原 repo', sourceUrl: anthropic('pptx') },
  { id: 26, slug: 'copywriter', name: '文案寫手', description: '銷售文案、廣告與商品描述，寫出會賣的字。', category: '創業賺錢', tags: ['創業/賺錢'], author: 'aicodedecode', license: 'MIT', sourceUrl: awesome('copywriter') },

  // ---- 健康生活 ----
  { id: 27, slug: 'fitness-program', name: '健身計畫', description: '目標導向訓練、營養搭配與進度追蹤表。', category: '健康生活', tags: ['健康生活'], author: 'revfactory', license: '授權未明（只連結）', sourceUrl: 'https://theskillharbor.com/products/revfactory-fitness-program/', warning: '非醫療建議；有傷病請先諮詢醫師或物理治療師。' },
  { id: 28, slug: 'mindfulness', name: '正念冥想教練', description: '引導冥想、連續打卡與提醒，養成每日靜心習慣。', category: '健康生活', tags: ['健康生活', '情感'], author: 'Skill Harbor 收錄', license: '授權未明（只連結）', sourceUrl: 'https://theskillharbor.com/collections/' },

  // ---- 科技新聞 / 遊戲娛樂 ----
  { id: 29, slug: 'tech-digest', name: '科技新聞摘要', description: '聚合 Hacker News 等 RSS，產生每日科技摘要。', category: '科技新聞', tags: ['科技新聞', 'AI 工具'], author: 'camilleroux', license: 'MIT', sourceUrl: 'https://github.com/camilleroux/tech-digest/tree/main/skills/digest' },
  { id: 30, slug: 'game-designer', name: '遊戲設計', description: '遊戲玩法、關卡與世界觀設計，從點子到企劃。', category: '遊戲娛樂', tags: ['遊戲娛樂'], author: 'aicodedecode', license: 'MIT', sourceUrl: awesome('game-designer') },
];
