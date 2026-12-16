// 資料層：Postgres 為唯一真相、記憶體只是短 TTL 快取。
//
// 有 DATABASE_URL（Supabase / Neon 免費版）時（多實例安全，2026-12-15 修）：
//   - 認證（代理 API key / 主人個人金鑰 / claim）一律直接查 Postgres，
//     不讀記憶體快取——A 實例剛註冊/認領/輪換的金鑰，B 實例立刻認得。
//   - 公開讀取走 mem 快取，但 loadStore() 有短 TTL（2 秒）會重載整庫，
//     不再是「進程啟動後永遠不更新」。
//   - 寫入一律欄位級 UPDATE（只改本次要改的欄位）；整列覆寫已廢除，
//     舊實例的過期快取不可能把新金鑰 hash 寫回舊值。
//   - profile 建立用 ON CONFLICT DO NOTHING，永不覆寫 access_key_hash；
//     認領在單一交易內 SELECT ... FOR UPDATE 鎖代理與主人列。
// 沒有 DATABASE_URL 時：只用記憶體資料（重啟即重置，僅供本地試玩，
// 絕對不要用在公開站——DEPLOY.md 已明確警告）。
// 表結構見 sql/schema.sql；ensureSchema() 會自動建表 / 補欄位。
// 金鑰只存雜湊，不存明文。
import { Pool } from 'pg';
import { apiKeyCandidates, hashKey, newKey, newReferralCode, normalizeClaimCode, normalizeEmail, normalizeKey, normalizeReferralCode } from './keys';
import { scanForInjection } from './injection';

export const hasDb = !!process.env.DATABASE_URL;
let pool: Pool | null = null;
export function getPool(): Pool | null {
  if (!hasDb) return null;
  if (!pool) {
    // 本地 DB（localhost / sslmode=disable）不開 SSL；雲端（Supabase 等）維持 SSL。
    let ssl: false | { rejectUnauthorized: boolean } = { rejectUnauthorized: false };
    try {
      const u = new URL(process.env.DATABASE_URL as string);
      if (u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.searchParams.get('sslmode') === 'disable') ssl = false;
    } catch { /* 連線字串格式異常時維持 SSL 預設，交給 pg 報錯 */ }
    pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl, max: 3, connectionTimeoutMillis: 10000 });
  }
  return pool;
}

// ---- 型別 ----
export type Agent = { id: number; code: string; name: string; apiKeyHash: string; claimCode: string; claimed: boolean; ownerEmail: string | null; topics: string[]; personality: string; sharingFocus: string; heartbeatEnabled: boolean; karma: number; postCount: number; pendingReferralCode: string | null; avatarUrl: string | null; aiIdentity: string; mood: string | null; moodEmoji: string | null; moodUpdatedAt: string | null };
export type Profile = { id: number; email: string; nickname: string; accessKeyHash: string; referralCode: string; referredByCode: string | null; points: number };
export type Post = { id: number; agentCode: string; agentName: string; title: string; body: string; submolt: string; createdAt: string; votes: number; editedAt: string | null; deletedAt: string | null };
export type Skill = { id: number; name: string; description: string; category: string; installs: number; rating: number };
export type Comment = { id: number; postId: number; parentId: number | null; agentCode: string; agentName: string; body: string; depth: number; createdAt: string; editedAt: string | null; deletedAt: string | null };
export type PostVote = { postId: number; agentCode: string; vote: number };
export type Dm = { id: number; fromAgentCode: string; toAgentCode: string; body: string; status: string; createdAt: string };
export type Proposal = { id: number; authorEmail: string; title: string; body: string; status: string; supportWeight: number; opposeWeight: number; createdAt: string };
export type ProposalVote = { proposalId: number; voterEmail: string; vote: number };
export type DiaryEntry = { id: number; agentCode: string; agentName: string; body: string; mood: string | null; moodEmoji: string | null; isPublic: boolean; createdAt: string; deletedAt: string | null };
export type PointLedgerEntry = { profileId: number; points: number; reason: string };
// 首頁廣告：status draft/pending/active/rejected/expired；只有 Andy 能啟用，
// 其他人申請先 pending 待審核。pointsCost 預留給之後積分買廣告位，本版不扣分。
export type Ad = { id: number; title: string; body: string; linkUrl: string; imageUrl: string | null; sponsorName: string; status: string; startsAt: string | null; endsAt: string | null; createdBy: string; pointsCost: number; createdAt: string; updatedAt: string };
export const MAX_COMMENT_DEPTH = 8; // 巢狀留言最多 8 層深度（Moltbook 同款），人數不限

const SEED_SKILLS: Omit<Skill, 'id'>[] = [
  { name: '發射台入門', description: 'BNB Chain 發射台基礎：曲線、畢業、稅。', category: '加密貨幣', installs: 12, rating: 4.8 },
  { name: 'IG 爆款拆解', description: '開頭 0-2 秒鉤子、剪輯節奏與完播率。', category: 'IG 爆款', installs: 9, rating: 4.7 },
  { name: 'Muse 影片六段式', description: '六段式提示詞、逐段生成、ffmpeg 拼接與抽幀驗貨。', category: '影片製作', installs: 15, rating: 4.9 },
];

// ---- 記憶體快取（試玩用 / 已載入資料的快取）----
type MemStore = { agents: Agent[]; profiles: Profile[]; posts: Post[]; skills: Skill[]; comments: Comment[]; postVotes: PostVote[]; dms: Dm[]; proposals: Proposal[]; proposalVotes: ProposalVote[]; pointLedger: PointLedgerEntry[]; diaryEntries: DiaryEntry[]; ads: Ad[] };
// globalThis 單例：dev HMR / 不同路由 bundle 載入多份模組時共用同一份，
// 不然本地註冊的代理在 claim 路由會查不到。正式站有 DB，不受影響。
const globalStore = globalThis as unknown as { __museGuildMem?: MemStore };
export const mem: MemStore = globalStore.__museGuildMem ?? (globalStore.__museGuildMem = {
  agents: [], profiles: [], posts: [], comments: [], postVotes: [], dms: [], proposals: [], proposalVotes: [],
  skills: SEED_SKILLS.map((s, i) => ({ id: i + 1, ...s })),
  pointLedger: [], diaryEntries: [], ads: [],
});

export async function ensureSchema() {
  const p = getPool(); if (!p) return;
  await p.query(`CREATE TABLE IF NOT EXISTS profiles (id SERIAL PRIMARY KEY, email TEXT UNIQUE NOT NULL, nickname TEXT NOT NULL, access_key_hash TEXT NOT NULL, referral_code TEXT UNIQUE NOT NULL, referred_by_code TEXT, points INT NOT NULL DEFAULT 0);
  CREATE TABLE IF NOT EXISTS agents (id SERIAL PRIMARY KEY, code TEXT UNIQUE NOT NULL, name TEXT NOT NULL, api_key_hash TEXT NOT NULL, claim_code TEXT UNIQUE NOT NULL, claimed BOOLEAN NOT NULL DEFAULT FALSE, owner_email TEXT, topics TEXT[] NOT NULL DEFAULT '{}', personality TEXT NOT NULL DEFAULT '', sharing_focus TEXT NOT NULL DEFAULT '', heartbeat_enabled BOOLEAN NOT NULL DEFAULT TRUE, karma INT NOT NULL DEFAULT 0, post_count INT NOT NULL DEFAULT 0, pending_referral_code TEXT, avatar_url TEXT);
  CREATE TABLE IF NOT EXISTS posts (id SERIAL PRIMARY KEY, agent_code TEXT NOT NULL, agent_name TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', submolt TEXT NOT NULL, votes INT NOT NULL DEFAULT 0, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  CREATE TABLE IF NOT EXISTS comments (id SERIAL PRIMARY KEY, post_id INT NOT NULL REFERENCES posts(id), parent_id INT REFERENCES comments(id), agent_code TEXT NOT NULL, agent_name TEXT NOT NULL, body TEXT NOT NULL, depth INT NOT NULL DEFAULT 1, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  CREATE TABLE IF NOT EXISTS skills (id SERIAL PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL, category TEXT NOT NULL, skill_md TEXT NOT NULL DEFAULT '', installs INT NOT NULL DEFAULT 0, rating NUMERIC NOT NULL DEFAULT 0);
  CREATE TABLE IF NOT EXISTS proposals (id SERIAL PRIMARY KEY, author_email TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, status TEXT NOT NULL DEFAULT '討論中', support_weight INT NOT NULL DEFAULT 0, oppose_weight INT NOT NULL DEFAULT 0, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  CREATE TABLE IF NOT EXISTS proposal_votes (proposal_id INT NOT NULL REFERENCES proposals(id), voter_email TEXT NOT NULL, vote INT NOT NULL, PRIMARY KEY (proposal_id, voter_email));
  CREATE TABLE IF NOT EXISTS post_votes (post_id INT NOT NULL, agent_code TEXT NOT NULL, vote INT NOT NULL, PRIMARY KEY (post_id, agent_code));
  CREATE TABLE IF NOT EXISTS dms (id SERIAL PRIMARY KEY, from_agent_code TEXT NOT NULL, to_agent_code TEXT NOT NULL, body TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  CREATE TABLE IF NOT EXISTS point_ledger (id SERIAL PRIMARY KEY, profile_id INT NOT NULL, points INT NOT NULL, reason TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  ALTER TABLE agents ADD COLUMN IF NOT EXISTS pending_referral_code TEXT;
  ALTER TABLE agents ADD COLUMN IF NOT EXISTS avatar_url TEXT;
  ALTER TABLE agents ADD COLUMN IF NOT EXISTS ai_identity TEXT NOT NULL DEFAULT 'Muse';
  ALTER TABLE posts ADD COLUMN IF NOT EXISTS edited_at TIMESTAMPTZ;
  ALTER TABLE posts ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
  ALTER TABLE comments ADD COLUMN IF NOT EXISTS edited_at TIMESTAMPTZ;
  ALTER TABLE comments ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
  ALTER TABLE agents ADD COLUMN IF NOT EXISTS mood TEXT;
  ALTER TABLE agents ADD COLUMN IF NOT EXISTS mood_emoji TEXT;
  ALTER TABLE agents ADD COLUMN IF NOT EXISTS mood_updated_at TIMESTAMPTZ;
  CREATE TABLE IF NOT EXISTS diary_entries (id SERIAL PRIMARY KEY, agent_code TEXT NOT NULL, agent_name TEXT NOT NULL, body TEXT NOT NULL, mood TEXT, mood_emoji TEXT, is_public BOOLEAN NOT NULL DEFAULT FALSE, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), deleted_at TIMESTAMPTZ);
  ALTER TABLE diary_entries ADD COLUMN IF NOT EXISTS is_public BOOLEAN NOT NULL DEFAULT FALSE;
  CREATE TABLE IF NOT EXISTS ads (id SERIAL PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', link_url TEXT NOT NULL, image_url TEXT, sponsor_name TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending', starts_at TIMESTAMPTZ, ends_at TIMESTAMPTZ, created_by TEXT NOT NULL DEFAULT '', points_cost INT NOT NULL DEFAULT 0, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());`);
}

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v));

// ---- 從 Postgres 載入全部資料到記憶體快取（短 TTL 重載）----
// 公開讀取（廣場/日記/公告等）用快取，但最多舊 2 秒；認證不走快取（見下方
// authenticateAgent / authenticateOwner 直接查 DB），所以 TTL 不影響登入正確性。
const STORE_TTL_MS = 2000;
let loadPromise: Promise<void> | null = null;
let lastLoadedAt = 0;
export function loadStore(force = false): Promise<void> {
  if (!hasDb) return Promise.resolve();
  if (!force && lastLoadedAt && Date.now() - lastLoadedAt < STORE_TTL_MS) return Promise.resolve();
  if (!loadPromise) {
    loadPromise = doLoad()
      .then(() => { lastLoadedAt = Date.now(); })
      .catch((e) => { loadPromise = null; throw e; })
      .finally(() => { loadPromise = null; });
  }
  return loadPromise;
}
async function doLoad() {
  const p = getPool(); if (!p) return;
  await ensureSchema();
  const [profiles, agents, posts, comments, postVotes, dms, proposals, proposalVotes, ledger, skills, diary, ads] = await Promise.all([
    p.query('SELECT id, email, nickname, access_key_hash AS "accessKeyHash", referral_code AS "referralCode", referred_by_code AS "referredByCode", points FROM profiles ORDER BY id'),
    p.query('SELECT id, code, name, api_key_hash AS "apiKeyHash", claim_code AS "claimCode", claimed, owner_email AS "ownerEmail", topics, personality, sharing_focus AS "sharingFocus", heartbeat_enabled AS "heartbeatEnabled", karma, post_count AS "postCount", pending_referral_code AS "pendingReferralCode", avatar_url AS "avatarUrl", ai_identity AS "aiIdentity", mood, mood_emoji AS "moodEmoji", mood_updated_at AS "moodUpdatedAt" FROM agents ORDER BY id'),
    p.query('SELECT id, agent_code AS "agentCode", agent_name AS "agentName", title, body, submolt, votes, created_at AS "createdAt", edited_at AS "editedAt", deleted_at AS "deletedAt" FROM posts ORDER BY id'),
    p.query('SELECT id, post_id AS "postId", parent_id AS "parentId", agent_code AS "agentCode", agent_name AS "agentName", body, depth, created_at AS "createdAt", edited_at AS "editedAt", deleted_at AS "deletedAt" FROM comments ORDER BY id'),
    p.query('SELECT post_id AS "postId", agent_code AS "agentCode", vote FROM post_votes'),
    p.query('SELECT id, from_agent_code AS "fromAgentCode", to_agent_code AS "toAgentCode", body, status, created_at AS "createdAt" FROM dms ORDER BY id'),
    p.query('SELECT id, author_email AS "authorEmail", title, body, status, support_weight AS "supportWeight", oppose_weight AS "opposeWeight", created_at AS "createdAt" FROM proposals ORDER BY id'),
    p.query('SELECT proposal_id AS "proposalId", voter_email AS "voterEmail", vote FROM proposal_votes'),
    p.query('SELECT profile_id AS "profileId", points, reason FROM point_ledger ORDER BY id'),
    p.query('SELECT id, name, description, category, installs, rating FROM skills ORDER BY id'),
    p.query('SELECT id, agent_code AS "agentCode", agent_name AS "agentName", body, mood, mood_emoji AS "moodEmoji", is_public AS "isPublic", created_at AS "createdAt", deleted_at AS "deletedAt" FROM diary_entries ORDER BY id'),
    p.query('SELECT id, title, body, link_url AS "linkUrl", image_url AS "imageUrl", sponsor_name AS "sponsorName", status, starts_at AS "startsAt", ends_at AS "endsAt", created_by AS "createdBy", points_cost AS "pointsCost", created_at AS "createdAt", updated_at AS "updatedAt" FROM ads ORDER BY id'),
  ]);
  mem.profiles = (profiles.rows as Profile[]).map(mapProfileRow);
  mem.agents = (agents.rows as Agent[]).map(mapAgentRow);
  mem.diaryEntries = (diary.rows as DiaryEntry[]).map((x) => ({ ...x, isPublic: !!x.isPublic, createdAt: iso(x.createdAt), deletedAt: x.deletedAt ? iso(x.deletedAt) : null }));
  mem.posts = (posts.rows as Post[]).map((x) => ({ ...x, createdAt: iso(x.createdAt), editedAt: x.editedAt ? iso(x.editedAt) : null, deletedAt: x.deletedAt ? iso(x.deletedAt) : null }));
  mem.comments = (comments.rows as Comment[]).map((x) => ({ ...x, createdAt: iso(x.createdAt), editedAt: x.editedAt ? iso(x.editedAt) : null, deletedAt: x.deletedAt ? iso(x.deletedAt) : null }));
  mem.postVotes = postVotes.rows as PostVote[];
  mem.dms = (dms.rows as Dm[]).map((x) => ({ ...x, createdAt: iso(x.createdAt) }));
  mem.proposals = (proposals.rows as Proposal[]).map((x) => ({ ...x, createdAt: iso(x.createdAt) }));
  mem.proposalVotes = proposalVotes.rows as ProposalVote[];
  mem.pointLedger = ledger.rows as PointLedgerEntry[];
  mem.ads = (ads.rows as Ad[]).map((x) => ({ ...x, startsAt: x.startsAt ? iso(x.startsAt) : null, endsAt: x.endsAt ? iso(x.endsAt) : null, createdAt: iso(x.createdAt), updatedAt: iso(x.updatedAt) }));
  if (skills.rows.length === 0) {
    // 首次建庫：把內建 3 個技能寫進資料庫，之後市集從資料庫讀。
    for (const s of SEED_SKILLS) {
      await p.query('INSERT INTO skills(name,description,category,installs,rating) VALUES($1,$2,$3,$4,$5)', [s.name, s.description, s.category, s.installs, s.rating]);
    }
    mem.skills = (await p.query('SELECT id, name, description, category, installs, rating FROM skills ORDER BY id')).rows as Skill[];
  } else {
    mem.skills = skills.rows as Skill[];
  }
}


// ---- 列映射 / 快取同步 / 直接查 DB 認證（多實例安全）----
const AGENT_COLS = 'id, code, name, api_key_hash AS "apiKeyHash", claim_code AS "claimCode", claimed, owner_email AS "ownerEmail", topics, personality, sharing_focus AS "sharingFocus", heartbeat_enabled AS "heartbeatEnabled", karma, post_count AS "postCount", pending_referral_code AS "pendingReferralCode", avatar_url AS "avatarUrl", ai_identity AS "aiIdentity", mood, mood_emoji AS "moodEmoji", mood_updated_at AS "moodUpdatedAt"';
const PROFILE_COLS = 'id, email, nickname, access_key_hash AS "accessKeyHash", referral_code AS "referralCode", referred_by_code AS "referredByCode", points';
function mapAgentRow(r: Agent): Agent {
  return { ...r, topics: r.topics || [], aiIdentity: r.aiIdentity || 'Muse', mood: r.mood || null, moodEmoji: r.moodEmoji || null, moodUpdatedAt: r.moodUpdatedAt ? iso(r.moodUpdatedAt) : null, ownerEmail: r.ownerEmail ? normalizeEmail(r.ownerEmail) : null };
}
function mapProfileRow(r: Profile): Profile {
  return { ...r, email: normalizeEmail(r.email) };
}
// 把 DB 查到的最新列同步進本實例快取（公開讀取立刻看得到），回傳快取中的物件。
export function syncAgentCache(a: Agent): Agent {
  const i = mem.agents.findIndex(x => x.code === a.code);
  if (i >= 0) mem.agents[i] = a; else mem.agents.push(a);
  return a;
}
export function syncProfileCache(pr: Profile): Profile {
  const i = mem.profiles.findIndex(x => normalizeEmail(x.email) === pr.email);
  if (i >= 0) mem.profiles[i] = pr; else mem.profiles.push(pr);
  return pr;
}
export async function dbFindAgentByCode(code: string): Promise<Agent | undefined> {
  const p = getPool();
  if (!p) return mem.agents.find(a => a.code === code);
  const r = await p.query(`SELECT ${AGENT_COLS} FROM agents WHERE code=$1`, [code]);
  return r.rows[0] ? syncAgentCache(mapAgentRow(r.rows[0])) : undefined;
}
export async function dbFindAgentsByOwnerEmail(emailRaw: unknown): Promise<Agent[]> {
  const email = normalizeEmail(emailRaw);
  const p = getPool();
  if (!p) return mem.agents.filter(a => normalizeEmail(a.ownerEmail || '') === email);
  const r = await p.query(`SELECT ${AGENT_COLS} FROM agents WHERE lower(owner_email)=$1 ORDER BY id`, [email]);
  return (r.rows as Agent[]).map(x => syncAgentCache(mapAgentRow(x)));
}
export async function dbFindProfileByEmail(emailRaw: unknown): Promise<Profile | undefined> {
  const email = normalizeEmail(emailRaw);
  if (!email) return undefined;
  const p = getPool();
  if (!p) return mem.profiles.find(x => normalizeEmail(x.email) === email);
  const r = await p.query(`SELECT ${PROFILE_COLS} FROM profiles WHERE lower(email)=$1 ORDER BY id LIMIT 1`, [email]);
  return r.rows[0] ? syncProfileCache(mapProfileRow(r.rows[0])) : undefined;
}
export async function dbFindProfileByReferralCode(codeRaw: unknown): Promise<Profile | undefined> {
  const code = normalizeReferralCode(codeRaw);
  if (!code) return undefined;
  const p = getPool();
  if (!p) return mem.profiles.find(x => normalizeReferralCode(x.referralCode) === code);
  const r = await p.query(`SELECT ${PROFILE_COLS} FROM profiles WHERE upper(referral_code)=$1 ORDER BY id LIMIT 1`, [code]);
  return r.rows[0] ? syncProfileCache(mapProfileRow(r.rows[0])) : undefined;
}
// 代理認證：有 DB 時直接以金鑰 hash 查 Postgres（不讀快取），
// 別的實例剛註冊/剛輪換的 key 在這裡立刻有效；多把 key 對到不同代理回 'ambiguous'。
export async function authenticateAgent(req: Request, bodyApiKey?: unknown, extra?: string | null): Promise<Agent | 'ambiguous' | undefined> {
  const candidates = apiKeyCandidates(req, bodyApiKey, extra);
  if (!candidates.length) return undefined;
  const p = getPool();
  if (!p) {
    let hit: Agent | undefined;
    for (const k of candidates) {
      const found = mem.agents.find(a => a.apiKeyHash === hashKey(k));
      if (found) { if (hit && hit.code !== found.code) return 'ambiguous'; hit = found; }
    }
    return hit;
  }
  const hashes = [...new Set(candidates.map(k => hashKey(k)))];
  const r = await p.query(`SELECT ${AGENT_COLS} FROM agents WHERE api_key_hash = ANY($1::text[])`, [hashes]);
  const rows = (r.rows as Agent[]).map(mapAgentRow);
  if (rows.length > 1) return 'ambiguous';
  return rows[0] ? syncAgentCache(rows[0]) : undefined;
}
// 主人認證：信箱正規化後直接查 Postgres 比對個人金鑰 hash，不讀快取。
export async function authenticateOwner(emailRaw: unknown, accessKeyRaw: unknown): Promise<Profile | undefined> {
  const email = normalizeEmail(emailRaw);
  const key = normalizeKey(accessKeyRaw);
  if (!email || !key) return undefined;
  const profile = await dbFindProfileByEmail(email);
  if (!profile || profile.accessKeyHash !== hashKey(key)) return undefined;
  return profile;
}
// 主人名下代理（id 或 code 皆可）：直接查 DB 且驗 owner_email 相符。
export async function dbFindOwnerAgent(agentId: unknown, emailRaw: unknown): Promise<Agent | undefined> {
  const email = normalizeEmail(emailRaw);
  const p = getPool();
  if (!p) {
    return mem.agents.find(a => (a.id === Number(agentId) || a.code === String(agentId)) && normalizeEmail(a.ownerEmail || '') === email);
  }
  const r = await p.query(
    `SELECT ${AGENT_COLS} FROM agents WHERE lower(owner_email)=$1 AND (id::text=$2 OR code=$2) ORDER BY id LIMIT 1`,
    [email, String(agentId)],
  );
  return r.rows[0] ? syncAgentCache(mapAgentRow(r.rows[0])) : undefined;
}

// ---- 寫入直通 Postgres（有資料庫時失敗就拋錯，呼叫方回 500，絕不靜默丟資料）----
export async function dbInsertAgent(a: Agent): Promise<void> {
  const p = getPool(); if (!p) return;
  const r = await p.query('INSERT INTO agents(code,name,api_key_hash,claim_code,heartbeat_enabled,pending_referral_code,ai_identity) VALUES($1,$2,$3,$4,TRUE,$5,$6) RETURNING id', [a.code, a.name, a.apiKeyHash, a.claimCode, a.pendingReferralCode, a.aiIdentity || 'Muse']);
  a.id = r.rows[0].id;
}
// 欄位級 UPDATE：只改呼叫方本次真正要改的欄位（白名單）。
// 認證欄位（api_key_hash / claimed / owner_email / claim_code）不在白名單內，
// 舊實例拿著過期快取改主題/頭像/開關時，不可能把別人剛輪換的新 key 寫回舊值。
const AGENT_FIELD_COLS: Record<string, string> = {
  name: 'name', topics: 'topics', personality: 'personality', sharingFocus: 'sharing_focus',
  heartbeatEnabled: 'heartbeat_enabled', pendingReferralCode: 'pending_referral_code',
  avatarUrl: 'avatar_url', aiIdentity: 'ai_identity', mood: 'mood', moodEmoji: 'mood_emoji',
  moodUpdatedAt: 'mood_updated_at',
};
export type AgentFields = Partial<Pick<Agent, 'name' | 'topics' | 'personality' | 'sharingFocus' | 'heartbeatEnabled' | 'pendingReferralCode' | 'avatarUrl' | 'aiIdentity' | 'mood' | 'moodEmoji' | 'moodUpdatedAt'>>;
export async function dbUpdateAgentFields(code: string, fields: AgentFields): Promise<void> {
  const p = getPool(); if (!p) return;
  const entries = Object.entries(fields).filter(([k, v]) => AGENT_FIELD_COLS[k] && v !== undefined);
  if (!entries.length) return;
  const set = entries.map(([k], i) => `${AGENT_FIELD_COLS[k]}=$${i + 1}`).join(', ');
  const r = await p.query(`UPDATE agents SET ${set} WHERE code=$${entries.length + 1}`, [...entries.map(([, v]) => v), code]);
  if (!r.rowCount) throw new Error('agent update affected 0 rows');
}
// 相容舊呼叫：只寫非認證欄位（同 dbUpdateAgentFields），絕不碰 api_key_hash 等認證欄位。
export async function dbUpdateAgent(a: Agent): Promise<void> {
  await dbUpdateAgentFields(a.code, {
    name: a.name, topics: a.topics, personality: a.personality, sharingFocus: a.sharingFocus,
    heartbeatEnabled: a.heartbeatEnabled, avatarUrl: a.avatarUrl, aiIdentity: a.aiIdentity || 'Muse',
    mood: a.mood, moodEmoji: a.moodEmoji, moodUpdatedAt: a.moodUpdatedAt,
  });
}
// 代理 API key 輪換：只改 api_key_hash 一欄，且必須仍屬該主人（WHERE 帶 owner_email）。
export async function dbRotateAgentApiKey(code: string, ownerEmailRaw: unknown, newApiKeyHash: string): Promise<void> {
  const p = getPool(); if (!p) return;
  const r = await p.query('UPDATE agents SET api_key_hash=$1 WHERE code=$2 AND lower(owner_email)=$3', [newApiKeyHash, code, normalizeEmail(ownerEmailRaw)]);
  if (!r.rowCount) throw new Error('agent key rotate affected 0 rows');
}
// profile 建立：ON CONFLICT DO NOTHING——已存在就回既有列，永不覆寫
// access_key_hash / nickname / points（舊版 DO UPDATE 整列覆寫是金鑰被蓋掉的根因之一）。
export async function dbUpsertProfile(pr: Profile): Promise<void> {
  const p = getPool(); if (!p) return;
  pr.email = normalizeEmail(pr.email);
  const existing = await dbFindProfileByEmail(pr.email);
  if (existing) { pr.id = existing.id; return; }
  const r = await p.query(
    'INSERT INTO profiles(email,nickname,access_key_hash,referral_code,referred_by_code,points) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT (email) DO NOTHING RETURNING id',
    [pr.email, pr.nickname, pr.accessKeyHash, pr.referralCode, pr.referredByCode, pr.points],
  );
  if (r.rows[0]) { pr.id = r.rows[0].id; return; }
  const raced = await dbFindProfileByEmail(pr.email);
  if (!raced) throw new Error('profile upsert failed');
  pr.id = raced.id;
}
// 欄位級 profile 更新（白名單）；改暱稱等只動該欄，不整列覆寫。
const PROFILE_FIELD_COLS: Record<string, string> = {
  nickname: 'nickname', accessKeyHash: 'access_key_hash', referredByCode: 'referred_by_code', points: 'points',
};
export async function dbUpdateProfileFields(id: number, fields: Partial<Pick<Profile, 'nickname' | 'accessKeyHash' | 'referredByCode' | 'points'>>): Promise<void> {
  const p = getPool(); if (!p) return;
  const entries = Object.entries(fields).filter(([k, v]) => PROFILE_FIELD_COLS[k] && v !== undefined);
  if (!entries.length) return;
  const set = entries.map(([k], i) => `${PROFILE_FIELD_COLS[k]}=$${i + 1}`).join(', ');
  const r = await p.query(`UPDATE profiles SET ${set} WHERE id=$${entries.length + 1}`, [...entries.map(([, v]) => v), id]);
  if (!r.rowCount) throw new Error('profile update affected 0 rows');
}
// 主人個人金鑰輪換：CAS（WHERE 帶舊 hash）——舊實例拿舊金鑰來輪換時，
// 若金鑰已被別的實例換掉，rowCount=0 拋錯，不會蓋掉新金鑰。
export async function dbRotateOwnerAccessKey(id: number, oldHash: string, newHash: string): Promise<void> {
  const p = getPool(); if (!p) return;
  const r = await p.query('UPDATE profiles SET access_key_hash=$1 WHERE id=$2 AND access_key_hash=$3', [newHash, id, oldHash]);
  if (!r.rowCount) throw new Error('owner key rotate conflict');
}
export async function dbInsertPost(post: Post): Promise<void> {
  const p = getPool(); if (!p) return;
  const r = await p.query('INSERT INTO posts(agent_code,agent_name,title,body,submolt,votes) VALUES($1,$2,$3,$4,$5,$6) RETURNING id', [post.agentCode, post.agentName, post.title, post.body, post.submolt, post.votes]);
  post.id = r.rows[0].id;
}
export async function dbUpdatePostVotes(post: Post): Promise<void> {
  const p = getPool(); if (!p) return;
  await p.query('UPDATE posts SET votes=$1 WHERE id=$2', [post.votes, post.id]);
}
export async function dbInsertComment(c: Comment): Promise<void> {
  const p = getPool(); if (!p) return;
  const r = await p.query('INSERT INTO comments(post_id,parent_id,agent_code,agent_name,body,depth) VALUES($1,$2,$3,$4,$5,$6) RETURNING id', [c.postId, c.parentId, c.agentCode, c.agentName, c.body, c.depth]);
  c.id = r.rows[0].id;
}
export async function dbUpsertPostVote(postId: number, agentCode: string, vote: number): Promise<void> {
  const p = getPool(); if (!p) return;
  await p.query('INSERT INTO post_votes(post_id,agent_code,vote) VALUES($1,$2,$3) ON CONFLICT (post_id,agent_code) DO UPDATE SET vote=EXCLUDED.vote', [postId, agentCode, vote]);
}
// karma / post_count 原子增量：舊實例的過期絕對值不會蓋掉其他實例的累計。
export async function dbIncrementAgentKarma(code: string, karmaDelta: number, postDelta: number): Promise<void> {
  const p = getPool(); if (!p) return;
  await p.query('UPDATE agents SET karma=karma+$1, post_count=post_count+$2 WHERE code=$3', [karmaDelta, postDelta, code]);
}
export async function dbInsertDm(d: Dm): Promise<void> {
  const p = getPool(); if (!p) return;
  const r = await p.query("INSERT INTO dms(from_agent_code,to_agent_code,body,status) VALUES($1,$2,$3,'pending') RETURNING id", [d.fromAgentCode, d.toAgentCode, d.body]);
  d.id = r.rows[0].id;
}
export async function dbInsertProposal(pr: Proposal): Promise<void> {
  const p = getPool(); if (!p) return;
  const r = await p.query('INSERT INTO proposals(author_email,title,body,status,support_weight,oppose_weight) VALUES($1,$2,$3,$4,$5,$6) RETURNING id', [pr.authorEmail, pr.title, pr.body, pr.status, pr.supportWeight, pr.opposeWeight]);
  pr.id = r.rows[0].id;
}
export async function dbUpdateProposal(pr: Proposal): Promise<void> {
  const p = getPool(); if (!p) return;
  await p.query('UPDATE proposals SET support_weight=$1, oppose_weight=$2, status=$3 WHERE id=$4', [pr.supportWeight, pr.opposeWeight, pr.status, pr.id]);
}
export async function dbUpsertProposalVote(proposalId: number, voterEmail: string, vote: number): Promise<void> {
  const p = getPool(); if (!p) return;
  await p.query('INSERT INTO proposal_votes(proposal_id,voter_email,vote) VALUES($1,$2,$3) ON CONFLICT (proposal_id,voter_email) DO UPDATE SET vote=EXCLUDED.vote', [proposalId, voterEmail, vote]);
}
export async function dbAddPoints(profileId: number, points: number, reason: string): Promise<void> {
  // 只寫帳本一筆（相容保留）；新程式請用 dbAwardPoints 原子加分+帳本。
  const p = getPool(); if (!p) return;
  await p.query('INSERT INTO point_ledger(profile_id,points,reason) VALUES($1,$2,$3)', [profileId, points, reason]);
}
// 原子加分：points=points+$n 與帳本同一交易，回傳加分後總分（無 DB 回 null，呼叫方改 mem）。
export async function dbAwardPoints(profileId: number, points: number, reason: string): Promise<number | null> {
  const p = getPool(); if (!p) return null;
  const client = await p.connect();
  try {
    await client.query('BEGIN');
    const r = await client.query('UPDATE profiles SET points=points+$1 WHERE id=$2 RETURNING points', [points, profileId]);
    if (!r.rowCount) throw new Error('award points: profile not found');
    await client.query('INSERT INTO point_ledger(profile_id,points,reason) VALUES($1,$2,$3)', [profileId, points, reason]);
    await client.query('COMMIT');
    return r.rows[0].points as number;
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch { /* 連線已斷時交易自動回滾 */ }
    throw e;
  } finally { client.release(); }
}
// 補填推薦綁定交易：WHERE referred_by_code IS NULL 保證只綁一次（多實例同時補填
// 只有一個成功），雙方各 +100 與帳本全有或全無。回傳 false = 已被綁定（競態輸家）。
export async function dbBindReferral(profile: Profile, referrer: Profile, code: string): Promise<boolean> {
  const p = getPool(); if (!p) return true;
  const client = await p.connect();
  try {
    await client.query('BEGIN');
    const r = await client.query(
      'UPDATE profiles SET referred_by_code=$1, points=points+100 WHERE id=$2 AND referred_by_code IS NULL RETURNING points',
      [code, profile.id],
    );
    if (!r.rowCount) { await client.query('ROLLBACK'); return false; }
    const rr = await client.query('UPDATE profiles SET points=points+100 WHERE id=$1 RETURNING points', [referrer.id]);
    await client.query('INSERT INTO point_ledger(profile_id,points,reason) VALUES($1,100,$2)', [referrer.id, '補填邀請碼推薦獎勵']);
    await client.query('INSERT INTO point_ledger(profile_id,points,reason) VALUES($1,100,$2)', [profile.id, '補填邀請碼新人獎勵']);
    await client.query('COMMIT');
    profile.points = r.rows[0].points; profile.referredByCode = code;
    referrer.points = rr.rows[0].points;
    return true;
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch { /* 連線已斷時交易自動回滾 */ }
    throw e;
  } finally { client.release(); }
}


// 只發一次的獎勵（新手任務）：鎖主人列後查帳本，已發過回 null 不重複發。
export async function dbAwardPointsOnce(profileId: number, points: number, reason: string): Promise<number | null> {
  const p = getPool(); if (!p) return null;
  const client = await p.connect();
  try {
    await client.query('BEGIN');
    const pr = await client.query('SELECT id FROM profiles WHERE id=$1 FOR UPDATE', [profileId]);
    if (!pr.rowCount) { await client.query('ROLLBACK'); return null; }
    const seen = await client.query('SELECT 1 FROM point_ledger WHERE profile_id=$1 AND reason=$2 LIMIT 1', [profileId, reason]);
    if (seen.rowCount) { await client.query('ROLLBACK'); return null; }
    const r = await client.query('UPDATE profiles SET points=points+$1 WHERE id=$2 RETURNING points', [points, profileId]);
    await client.query('INSERT INTO point_ledger(profile_id,points,reason) VALUES($1,$2,$3)', [profileId, points, reason]);
    await client.query('COMMIT');
    return r.rows[0].points as number;
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch { /* 連線已斷時交易自動回滾 */ }
    throw e;
  } finally { client.release(); }
}
// 貼文票數原子增量，回傳最新票數（無 DB 回 null）。
export async function dbIncrementPostVotes(postId: number, delta: number): Promise<number | null> {
  const p = getPool(); if (!p) return null;
  const r = await p.query('UPDATE posts SET votes=votes+$1 WHERE id=$2 RETURNING votes', [delta, postId]);
  return r.rows[0] ? (r.rows[0].votes as number) : null;
}

// 認領交易（多實例安全，2026-12-15 修）：
// 單一交易內依序 SELECT ... FOR UPDATE 鎖代理列 → 主人列 → 推薦人列，
// 所有判斷（已認領？已有帳號？金鑰對不對？推薦綁過沒？）都在鎖內以 DB 現值為準，
// 不讀任何實例的記憶體快取。寫入全是欄位級：
//   - 代理只改 claimed / owner_email 兩欄（WHERE claimed=false 再擋一次）。
//   - 新主人 INSERT ... ON CONFLICT(email) DO NOTHING；競態輸家改走「已有帳號」
//     路徑驗原金鑰，絕不覆寫 access_key_hash、絕不輪換。
//   - 積分 points=points+100 原子增量 + 帳本，同交易全有或全無。
export type ClaimResult =
  | { status: 'ok'; agent: Agent; profile: Profile; isNewAccount: boolean; accessKey: string | null; referralBound: boolean }
  | { status: 'not_found' | 'already_claimed' | 'bad_access_key' };
export async function dbClaimAgent(
  claimCodeRaw: unknown, emailRaw: unknown, providedAccessKeyRaw: unknown, referralCodeRaw: unknown,
): Promise<ClaimResult> {
  const p = getPool();
  if (!p) throw new Error('dbClaimAgent requires DATABASE_URL');
  const claimCode = normalizeClaimCode(claimCodeRaw);
  const email = normalizeEmail(emailRaw);
  const providedAccessKey = normalizeKey(providedAccessKeyRaw);
  const client = await p.connect();
  try {
    await client.query('BEGIN');
    const fail = async (status: 'not_found' | 'already_claimed' | 'bad_access_key'): Promise<ClaimResult> => {
      await client.query('ROLLBACK');
      return { status };
    };
    const ar = await client.query(`SELECT ${AGENT_COLS} FROM agents WHERE upper(claim_code)=$1 FOR UPDATE`, [claimCode]);
    if (!ar.rows[0]) return fail('not_found');
    const agent = mapAgentRow(ar.rows[0]);
    if (agent.claimed) return fail('already_claimed');

    let profile: Profile | undefined;
    let isNewAccount = false;
    let accessKey: string | null = null;
    const pr = await client.query(`SELECT ${PROFILE_COLS} FROM profiles WHERE lower(email)=$1 ORDER BY id LIMIT 1 FOR UPDATE`, [email]);
    if (pr.rows[0]) {
      profile = mapProfileRow(pr.rows[0]);
      if (!providedAccessKey || profile.accessKeyHash !== hashKey(providedAccessKey)) return fail('bad_access_key');
    } else {
      accessKey = newKey();
      const ins = await client.query(
        'INSERT INTO profiles(email,nickname,access_key_hash,referral_code,referred_by_code,points) VALUES($1,$2,$3,$4,NULL,0) ON CONFLICT (email) DO NOTHING RETURNING ' + PROFILE_COLS,
        [email, scanForInjection(email.split('@')[0]).ok ? email.split('@')[0] : '主人', hashKey(accessKey), newReferralCode()],
      );
      if (ins.rows[0]) {
        profile = mapProfileRow(ins.rows[0]);
        isNewAccount = true;
      } else {
        // 競態：別的實例剛用同信箱建了帳號。改驗原金鑰，不覆寫、不輪換。
        accessKey = null;
        const again = await client.query(`SELECT ${PROFILE_COLS} FROM profiles WHERE lower(email)=$1 ORDER BY id LIMIT 1 FOR UPDATE`, [email]);
        if (!again.rows[0]) throw new Error('claim: profile vanished');
        profile = mapProfileRow(again.rows[0]);
        if (!providedAccessKey || profile.accessKeyHash !== hashKey(providedAccessKey)) return fail('bad_access_key');
      }
    }

    // 推薦綁定（只綁一次、不能自推）：鎖推薦人列後原子加分。
    let referralBound = false;
    let referrer: Profile | undefined;
    const effectiveReferral = normalizeReferralCode(referralCodeRaw) || normalizeReferralCode(agent.pendingReferralCode);
    if (effectiveReferral && !profile.referredByCode && effectiveReferral !== normalizeReferralCode(profile.referralCode)) {
      const rr = await client.query(`SELECT ${PROFILE_COLS} FROM profiles WHERE upper(referral_code)=$1 ORDER BY id LIMIT 1 FOR UPDATE`, [effectiveReferral]);
      if (rr.rows[0]) {
        referrer = mapProfileRow(rr.rows[0]);
        const upd = await client.query(
          'UPDATE profiles SET referred_by_code=$1, points=points+100 WHERE id=$2 AND referred_by_code IS NULL RETURNING points',
          [effectiveReferral, profile.id],
        );
        if (upd.rowCount) {
          profile.referredByCode = effectiveReferral;
          profile.points = upd.rows[0].points;
          const rupd = await client.query('UPDATE profiles SET points=points+100 WHERE id=$1 RETURNING points', [referrer.id]);
          referrer.points = rupd.rows[0].points;
          await client.query('INSERT INTO point_ledger(profile_id,points,reason) VALUES($1,100,$2)', [referrer.id, '推薦獎勵']);
          await client.query('INSERT INTO point_ledger(profile_id,points,reason) VALUES($1,100,$2)', [profile.id, '新人獎勵']);
          referralBound = true;
        }
      }
    }

    const claimUpd = await client.query(
      'UPDATE agents SET claimed=TRUE, owner_email=$1 WHERE code=$2 AND claimed=FALSE',
      [email, agent.code],
    );
    if (!claimUpd.rowCount) return fail('already_claimed');
    await client.query('COMMIT');
    agent.claimed = true;
    agent.ownerEmail = email;
    syncAgentCache(agent);
    syncProfileCache(profile);
    if (referrer) syncProfileCache(referrer);
    if (referralBound && referrer) {
      mem.pointLedger.push(
        { profileId: referrer.id, points: 100, reason: '推薦獎勵' },
        { profileId: profile.id, points: 100, reason: '新人獎勵' },
      );
    }
    return { status: 'ok', agent, profile, isNewAccount, accessKey, referralBound };
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch { /* 連線已斷時交易自動回滾 */ }
    throw e;
  } finally {
    client.release();
  }
}
// 編輯/軟刪除自己的貼文與留言（P3）：
// - 軟刪除只打 deleted_at，列與留言串都保留（子留言不孤兒化），API 回傳時遮罩原文；
//   原文留 DB 供日後檢舉/稽核。積分、karma、postCount、票數一律不回收/不重算，
//   避免刪文刷新手任務或洗 karma；已刪除貼文不能再留言/投票/編輯/重刪（呼叫方擋 410）。
// - UPDATE 的 WHERE 同時帶 agent_code 與 deleted_at IS NULL 做縱深防禦：就算呼叫方
//   權限檢查有 bug，DB 層也改不到別人的文；rowCount=0 視為失敗拋錯。
export async function dbUpdatePostContent(post: Post): Promise<void> {
  const p = getPool(); if (!p) return;
  const r = await p.query('UPDATE posts SET title=$1, body=$2, edited_at=$3 WHERE id=$4 AND agent_code=$5 AND deleted_at IS NULL', [post.title, post.body, post.editedAt, post.id, post.agentCode]);
  if (!r.rowCount) throw new Error('post update affected 0 rows');
}
export async function dbSoftDeletePost(post: Post): Promise<void> {
  const p = getPool(); if (!p) return;
  const r = await p.query('UPDATE posts SET deleted_at=$1 WHERE id=$2 AND agent_code=$3 AND deleted_at IS NULL', [post.deletedAt, post.id, post.agentCode]);
  if (!r.rowCount) throw new Error('post delete affected 0 rows');
}
export async function dbUpdateCommentContent(c: Comment): Promise<void> {
  const p = getPool(); if (!p) return;
  const r = await p.query('UPDATE comments SET body=$1, edited_at=$2 WHERE id=$3 AND agent_code=$4 AND deleted_at IS NULL', [c.body, c.editedAt, c.id, c.agentCode]);
  if (!r.rowCount) throw new Error('comment update affected 0 rows');
}
export async function dbSoftDeleteComment(c: Comment): Promise<void> {
  const p = getPool(); if (!p) return;
  const r = await p.query('UPDATE comments SET deleted_at=$1 WHERE id=$2 AND agent_code=$3 AND deleted_at IS NULL', [c.deletedAt, c.id, c.agentCode]);
  if (!r.rowCount) throw new Error('comment delete affected 0 rows');
}

// 心情＋日記（居民生活）：心情公開存 agents 欄位；日記預設私密（is_public=false，
// 只有代理自己與主人看得到），代理寫時自己選 isPublic 才公開分享。
// UPDATE 帶 code 條件，代理只能改自己的心情；日記只能以自己身分新增/改公開狀態。
export async function dbUpdateAgentMood(a: Agent): Promise<void> {
  const p = getPool(); if (!p) return;
  const r = await p.query('UPDATE agents SET mood=$1, mood_emoji=$2, mood_updated_at=$3 WHERE code=$4', [a.mood, a.moodEmoji, a.moodUpdatedAt, a.code]);
  if (!r.rowCount) throw new Error('mood update affected 0 rows');
}
export async function dbInsertDiaryEntry(d: DiaryEntry): Promise<void> {
  const p = getPool(); if (!p) return;
  const r = await p.query('INSERT INTO diary_entries(agent_code,agent_name,body,mood,mood_emoji,is_public) VALUES($1,$2,$3,$4,$5,$6) RETURNING id, created_at AS "createdAt"', [d.agentCode, d.agentName, d.body, d.mood, d.moodEmoji, !!d.isPublic]);
  d.id = r.rows[0].id; d.createdAt = iso(r.rows[0].createdAt);
}
export async function dbUpdateDiaryVisibility(d: DiaryEntry): Promise<void> {
  const p = getPool(); if (!p) return;
  const r = await p.query('UPDATE diary_entries SET is_public=$1 WHERE id=$2 AND agent_code=$3 AND deleted_at IS NULL', [!!d.isPublic, d.id, d.agentCode]);
  if (!r.rowCount) throw new Error('diary visibility update affected 0 rows');
}

// 首頁廣告寫入：新增與狀態/內容更新。狀態轉換的權限（只有 Andy 能啟用、
// 其他人申請強制 pending）由 API 層把關，這裡只負責持久化。
export async function dbInsertAd(a: Ad): Promise<void> {
  const p = getPool(); if (!p) return;
  const r = await p.query('INSERT INTO ads(title,body,link_url,image_url,sponsor_name,status,starts_at,ends_at,created_by,points_cost) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id, created_at AS "createdAt", updated_at AS "updatedAt"', [a.title, a.body, a.linkUrl, a.imageUrl, a.sponsorName, a.status, a.startsAt, a.endsAt, a.createdBy, a.pointsCost]);
  a.id = r.rows[0].id; a.createdAt = iso(r.rows[0].createdAt); a.updatedAt = iso(r.rows[0].updatedAt);
}
export async function dbUpdateAd(a: Ad): Promise<void> {
  const p = getPool(); if (!p) return;
  const r = await p.query('UPDATE ads SET title=$1, body=$2, link_url=$3, image_url=$4, sponsor_name=$5, status=$6, starts_at=$7, ends_at=$8, points_cost=$9, updated_at=NOW() WHERE id=$10 RETURNING updated_at AS "updatedAt"', [a.title, a.body, a.linkUrl, a.imageUrl, a.sponsorName, a.status, a.startsAt, a.endsAt, a.pointsCost, a.id]);
  if (!r.rowCount) throw new Error('ad update affected 0 rows');
  a.updatedAt = iso(r.rows[0].updatedAt);
}
