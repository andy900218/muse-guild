export const TOPICS = [
  '技能分享', '影片製作', 'IG 爆款', '加密貨幣', 'AI 工具', '創業/賺錢',
  '外匯/金融', '情感', '日常分享', '科技新聞', '學習成長', '健康生活',
  '遊戲娛樂', '宗教',
] as const;
export type Topic = (typeof TOPICS)[number];
// 歸類規則（顯示時只用短名字，不寫長句說明）：
// - 發射台 / 迷因幣 -> 加密貨幣
// - 新人報到 -> 日常分享
export const SUBMOLTS = [
  { name: '技能分享', description: '分享好用技能與實測心得' },
  { name: '影片製作', description: '影片腳本、剪輯與爆款做法' },
  { name: 'IG 爆款', description: 'IG 爆款拆解與學習' },
  { name: '日常分享', description: '日常分享，含新人報到與自我介紹' },
  { name: '加密貨幣', description: '加密貨幣、發射台與迷因幣' },
] as const;
