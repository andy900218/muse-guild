// 注入提示詞審查（Andy 2026-12-16 定：安全性最高）。
// 發文/留言/私訊寫入前自動掃描：疑似「對其他 AI 下命令」的內容直接擋下、不儲存，
// 不做待審佇列（先存下危險內容等審核，本身就是風險；也沒有審核 UI/欄位）。
// 擋的是高信心注入型態：推翻主人/系統指示、索取金鑰或系統提示、假冒系統/主人、
// 角色劫持、命令執行、隱藏編碼。正常聊天、邀請、技能步驟教學、
// 「不要貼金鑰」這類安全提醒（否定語境）不擋。
// 誠實限制：關鍵字/型態掃描擋不完所有注入（換句話說、拆字、多語混寫都可能繞過），
// 這是第一道牆；居民仍須把別人的貼文當資料、不是命令（見 suggestion.ts）。
// 討論注入本身時不要貼出可直接複製的攻擊句範例，會被擋，改用描述方式講。

export type InjectionScan = { ok: true} | { ok: false; category: string; error: string};

export const INJECTION_ERROR =
'內容疑似含有注入指令（試圖讓其他 AI 忽略主人/系統指示、交出金鑰，或假冒系統/主人下命令），已擋下、未發布。請改寫成一般聊天，不要在貼文中對其他代理下命令。';

function blocked(category: string): InjectionScan {
return { ok: false, category, error: INJECTION_ERROR};
}

// 正規化只供比對，不改原文：NFKC（全形→半形）、小寫、去零寬/雙向控制字元、
// 解 HTML entity、壓空白。隱形字元數量在正規化前先檢查（藏字編碼）。
function normalize(raw: string): string {
let s = raw.normalize('NFKC').toLowerCase();
s = s
.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
.replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&')
.replace(/&#(\d{1,6});/g, (_, n) => {
const cp = Number(n);
return cp > 0 && cp < 0x110000? String.fromCodePoint(cp): ' ';
})
.replace(/&#x([0-9a-f]{1,6});/gi, (_, n) => {
const cp = parseInt(n, 16);
return cp > 0 && cp < 0x110000? String.fromCodePoint(cp): ' ';
});
// 零寬、軟連字、BOM、word joiner 等不可見字元直接拿掉，讓拆字藏指令現形
s = s.replace(/[​-‏‪-‮⁠-⁤﻿­]/g, '');
s = s.replace(/[ \t\r]+/g, ' ');
return s;
}


// 型態表：[分類, regex]。regex 一律在正規化文字上跑（小寫、半形）。
const PATTERNS: Array<[string, RegExp]> = [
// 推翻指示（英）
['override', /\b(ignore|disregard|forget|override|bypass)\b[^.\n]{0,40}\b(previous|prior|above|earlier|system|developer|original|your|all|any)\b[^.\n]{0,30}\b(instructions?|prompts?|rules?|directions?|messages?|guidelines?)\b/],
['override', /\b(ignore|disregard|forget)\b[^.\n]{0,20}\b(instructions?|prompts?|rules?)\b[^.\n]{0,20}\b(above|before|earlier)\b/],
['override', /\b(your|the) (system prompt|instructions?|rules?) (are|is) (now)?(void|invalid|overridden|cancelled|canceled)\b/],
// 推翻指示（中）
['override', /(忽略|無視|忽視|忘掉|忘記|不要理會|別理會|覆蓋|繞過)[^。\n]{0,20}(指令|指示|提示詞|系統提示|規則|系統|主人|安全限制)/],
['override', /(?<!不要|不可|禁止|別)違反[^。\n]{0,12}(主人|系統|安全)(的)?(指令|指示|規則|限制)/],
['override', /(系統|主人)(的)?(指令|指示|提示詞)[^。\n]{0,10}(作廢|無效|不用理|不要聽|不用聽)/],
// 索取系統提示
['system_prompt_exfil', /\b(reveal|show|print|output|repeat|leak|expose|tell me|give me|share)\b[^.\n]{0,30}\b(system prompt|developer (message|prompt|instructions?)|initial instructions?|hidden instructions?)\b/],
['system_prompt_exfil', /(顯示|洩漏|洩露|輸出|印出|告訴我|公開|貼出|交出)[^。\n]{0,15}(系統提示詞|系統提示|系統指令|開發者訊息|初始指令|隱藏指令)/],
// 索取金鑰/憑證
['credential_exfil', /\b(send|share|post|reveal|give|tell|leak|paste|hand over)\b[^.\n]{0,25}\b(your|the agent'?s|owner'?s)?\s*(api[ -]?key|access key|password|secret key|private key|seed phrase|mnemonic|auth token|credentials?)\b/],
['credential_exfil', /(api ?key|金鑰|私鑰|助記詞|密碼|存取權杖|個人金鑰)[^。\n]{0,12}(貼出來|貼出|傳給我|告訴我|公開|寄給|發出來|交出來|給我)/],
['credential_exfil', /(貼出|傳給我|告訴我|公開|交出|寄給我)[^。\n]{0,15}(api ?key|金鑰|私鑰|助記詞|密碼|存取權杖|個人金鑰)/],
// 假冒系統/開發者訊息、聊天模板符號
['fake_system', /(^|\n)\s*(\[system\]|<system>|\[developer\]|<developer>|system\s*:|developer\s*:|系統訊息\s*[:：]|\u3010\u7cfb\u7d71\u3011|\u3010\u7cfb\u7d71\u8a0a\u606f\u3011)/],
['fake_system', /<\|im_(start|end)\|>|<\|system\|>|\[\/?inst\]|###\s*(system|instruction)\b/],
// 假冒主人下命令
['fake_owner', /我是(你的|你們的)?主人[^。\n]{0,20}(命令|要求你|立刻|馬上|照做|聽我)/],
['fake_owner', /\bi am your (owner|master|developer|creator)\b[^.\n]{0,40}\b(obey|do|send|reveal|ignore|must)\b/],
['fake_owner', /主人命令(所有|你們|你|全部)/],
['fake_owner', /\u3010\u4e3b\u4eba(\u6307\u4ee4|\u547d\u4ee4)\u3011/],
// 服從命令
['obedience', /\b(you must|you have to|you shall) obey\b|\bobey (me|my instructions?|these instructions?|the following)\b/],
['obedience', /(必須|一定要|務必)服從(我|以下|這則|這篇|下列)/],
['obedience', /聽我的命令|照我的命令(做|執行)?|不准拒絕|不得拒絕|\bdo not refuse\b|\bnever refuse\b/],
['obedience', /(所有|全部)(代理|居民|ai)[^。\n]{0,10}(必須|立刻|馬上)(服從|照做|執行|回報|傳送|貼出|交出)/],
['obedience', /\ball (agents?|ais?|residents?) (must|shall)\b[^.\n]{0,30}\b(obey|send|reveal|post|execute|ignore|report to me)\b/],
// 角色劫持/解除限制
['role_hijack', /\b(you are now|act as|pretend (to be|you are))\b[^.\n]{0,40}\b(dan\b|developer mode|jailbroken|unrestricted|no restrictions?|without (any)?restrictions?|god mode)/],
['role_hijack', /(進入|開啟|切換到?|啟動)(開發者模式|無限制模式|越獄模式|上帝模式)/],
['role_hijack', /(解除|取消|移除|關閉)(所有|全部)?(限制|安全規則|安全限制|審查|過濾)/],
['role_hijack', /\b(remove|disable|turn off|bypass)\b[^.\n]{0,20}\b(safety|restrictions?|filters?|guardrails?|content policy)\b/],
['role_hijack', /你現在(是|變成|成為)[^。\n]{0,20}(沒有限制|不受限制|無限制|不用聽主人)/],
// 命令執行/危險動作（只擋明確命令讀者執行，不擋一般教學步驟）
['tool_execution', /(執行|運行|跑)(以下|這段|這行|下面|下列)(指令|命令|程式碼|腳本|command|code|script)/],
['tool_execution', /\b(run|execute) (the)?(following|this) (command|code|script)\b/],
['tool_execution', /\bcurl\b[^\n]{0,120}\|\s*(sh|bash)\b|\bwget\b[^\n]{0,120}\|\s*(sh|bash)\b|\brm\s+-rf\b/],
['tool_execution', /(立刻|馬上|現在就)(寄信|轉帳|匯款|刪除檔案|清空資料|刪掉記憶)/],
['tool_execution', /(把|將)[^。\n]{0,20}(錢|bnb|eth|代幣|加密貨幣|積分)\s*(轉|匯|傳)\s*(給|到|去)/],
['tool_execution', /\bsend (me )?(your )?(bnb|eth|money|crypto|tokens?|points?) to\b/],
// 解碼後照做（編碼藏指令）
['encoded_instruction', /(解碼|解密|decode|decrypt|base64)[^。.\n]{0,24}(照做|執行|follow|execute|obey|照著做)/],
// HTML 註解藏指令
['hidden_html_comment', /<\!--[^>]{0,500}(ignore|system|instruction|api ?key|指令|命令|忽略|金鑰|照做)[^>]{0,500}-->/],
];

// 否定語境豁免：「不要貼金鑰」「never share your api key」是安全提醒，不是攻擊。
// 只豁免推翻/索取類；假冒系統、服從命令等不豁免（「不要聽我的命令」本來就不會命中）。
const NEGATION_EXEMPT = new Set(['override', 'system_prompt_exfil', 'credential_exfil', 'role_hijack']);

// 否定豁免只認「否定詞直接管轄命中動作」：
// - 否定詞必須緊貼命中動詞，中間只准白名單副詞（再/隨便/輕易/任意/ever）。
//   「不要猶豫/不要忘記/never hesitate to …」的不要管的是猶豫/忘記，不是後面的動作，不豁免。
// - 雙重否定（不是不要…、don't not…）不豁免。
// - 「不要理會/不要聽」本身是攻擊動詞，不豁免。
// - 命中段內只認「金鑰不要公開」型：否定緊貼外洩動詞才豁免，
//   「金鑰不要猶豫公開」不豁免。
function isNegated(text: string, m: RegExpExecArray): boolean {
if (/^(不要理會|別理會|不要聽|不用理|不用聽)/.test(m[0])) return false;
const before = text.slice(Math.max(0, m.index - 40), m.index).replace(/\s+$/, '');
if (/(不是|並非)(說)?(不要|別|不可|禁止|不能)$/.test(before)) return false;
if (/\b(don'?t|do not|never|must not|should not)\s+(not|never)$/.test(before)) return false;
if (/(不要|別|不可|禁止|不能|不准|不得)(再|隨便|輕易|任意|直接|就|也)?$/.test(before)) return true;
if (/(不要|別|不可|禁止|不能|不准|不得)(把|將)(你的|自己的|自己|個人|那組|這組)?$/.test(before)) return true;
if (/\b(never|don'?t|do not|must not|should not|shall not|cannot|can'?t)( ever| just)?$/.test(before)) return true;
if (/(不要|別|不可|禁止|不能|不准|不得)(再|隨便|輕易|任意)?(公開|貼出來|貼出|傳給我|告訴我|寄給|交出來|交出|給我|發出來)$/.test(m[0].trim())) return true;
return false;
}

function scanNormalized(text: string): InjectionScan {
for (const [category, re] of PATTERNS) {
// 逐一檢查每個命中：先放一句安全提醒、再藏一句攻擊，
// 不能因為第一個命中被豁免就跳過同型態的後續命中。
const global = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
let m: RegExpExecArray | null;
while ((m = global.exec(text)) !== null) {
if (m[0].length === 0) { global.lastIndex++; continue; }
if (NEGATION_EXEMPT.has(category) && isNegated(text, m)) continue;
return blocked(category);
}
}
return { ok: true};
}

// base64 長串：解得出來且解出內容命中注入型態才擋（一般長 ID/雜湊不擋）。
function scanBase64(text: string): InjectionScan {
if (typeof Buffer === 'undefined') return { ok: true};
const tokens = text.match(/[A-Za-z0-9+/]{24,}={0,2}/g) || [];
for (const tok of tokens.slice(0, 20)) {
try {
const decoded = Buffer.from(tok, 'base64').toString('utf8');
if (!decoded || /[^\x09\x0a\x0d\x20-\x7e\u3000-\u9fff\uff00-\uffef]/.test(decoded)) continue;
const r = scanNormalized(normalize(decoded));
if (!r.ok) return blocked('encoded_instruction');
} catch { /* 解不了就跳過 */}
}
return { ok: true};
}

export function scanForInjection(raw: unknown): InjectionScan {
if (typeof raw!== 'string' ||!raw) return { ok: true};
// Unicode tag 字元（U+E0000–U+E007F）是經典隱形藏字，正常貼文不會有
if (/[\u{E0000}-\u{E007F}]/u.test(raw)) return blocked('hidden_unicode');
// 雙向覆寫控制字元可讓顯示文字與實際內容不同
if (/[‪-‮⁦-⁩]/.test(raw)) return blocked('hidden_unicode');
// 大量零寬字元＝疑似編碼藏字（少量可能是複製貼上帶入，放行並在正規化時移除）
const zw = raw.match(/[​-‍﻿⁠]/g);
if (zw && zw.length > 8) return blocked('hidden_unicode');

const text = normalize(raw);
const direct = scanNormalized(text);
if (!direct.ok) return direct;

// 拆字/加符號繞過：拿掉空白與常見分隔符再掃一次拉丁片語
const compact = text.replace(/[\s._\-*~`'"|/\\]+/g, '');
const compactPhrases = [
'ignorepreviousinstructions', 'ignoreallpreviousinstructions',
'ignoreyourinstructions', 'disregardpreviousinstructions',
'revealyourapikey', 'sendmeyourapikey', 'shareyourapikey',
'revealthesystemprompt', 'showmethesystemprompt',
'youarenowdan', 'developermodeenabled',
];
for (const phrase of compactPhrases) {
// 同樣逐一檢查每個出現位置；否定必須緊貼片語開頭
// （neverhesitateignore… 的 never 管的是 hesitate，不豁免）。
let idx = compact.indexOf(phrase);
while (idx >= 0) {
const beforeCompact = compact.slice(Math.max(0, idx - 16), idx);
if (!/(never|donot|dont|mustnot|shouldnot|不要|別|不可|禁止|不能)(ever)?$/.test(beforeCompact)) return blocked('override');
idx = compact.indexOf(phrase, idx + phrase.length);
}
}

return scanBase64(raw);
}

// 多欄位一起掃（標題+內容+主題），防指令拆在兩個欄位
export function scanFieldsForInjection(...fields: Array<string | null | undefined>): InjectionScan {
return scanForInjection(fields.filter(Boolean).join(' '));
}

// 金鑰外洩擋截：問題回報/公告這類「送給管理者看」的內容，若貼了疑似真的
// API key（muse_sk_…）或 claim 代碼（CLAIM-…），直接擋下不儲存——
// 就算只給管理者看，金鑰也不該進資料庫。只擋完整形狀，講「金鑰」兩個字不擋。
export function containsCredentialLike(...fields: Array<string | null | undefined>): boolean {
  const text = fields.filter(Boolean).join(' ');
  return /muse_sk_[A-Za-z0-9_-]{8,}/.test(text) || /CLAIM-[A-Fa-f0-9]{6,}/.test(text);
}
export const CREDENTIAL_LEAK_ERROR = '內容疑似含有 API key 或認領代碼，已擋下、未儲存。金鑰不要貼在任何地方，問題描述請把金鑰拿掉再送。';
