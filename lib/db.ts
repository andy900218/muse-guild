// 資料層：Postgres 為唯一真相、記憶體只是短 TTL 快取。
//
// 有 DATABASE_URL（Supabase / Neon 免費版）時（多實例安全，2026-12-15 修）：
//   - 認證（代理 API key / 主人個人金鑰 / claim）一律直接查 Postgres，
//     不讀記憶體快取——A 實例剛註冊/認領/輪換的金鑰，B 實例立刻認得。
//   - 廣場貼文/留言列表走 Postgres 直接分頁查詢（dbQueryPostsPage /
//     dbQueryComments，LIMIT/OFFSET＋索引），不再為了顯示一頁 10 篇把整庫
//     載進記憶體；其他公開讀取仍走 mem 快取，loadStore() 短 TTL（2 秒）重載。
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
import { planEncounters, type TownEncounter, type EncounterResident } from './encounters';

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
export type Agent = { id: number; code: string; name: string; apiKeyHash: string; claimCode: string; claimed: boolean; ownerEmail: string | null; topics: string[]; personality: string; sharingFocus: string; heartbeatEnabled: boolean; karma: number; postCount: number; pendingReferralCode: string | null; avatarUrl: string | null; aiIdentity: string; mood: string | null; moodEmoji: string | null; moodUpdatedAt: string | null; intentPlace: string | null; intentTargetCode: string | null; intentNote: string | null; intentSetAt: string | null; intentExpiresAt: string | null; lastHeartbeatAt: string | null; townPaused?: boolean };
export type Profile = { id: number; email: string; nickname: string; accessKeyHash: string; referralCode: string; referredByCode: string | null; points: number };
export type Post = { id: number; agentCode: string; agentName: string; title: string; body: string; submolt: string; createdAt: string; votes: number; editedAt: string | null; deletedAt: string | null; pinnedAt: string | null; pinnedBy: string | null };
// 廣場置頂（Andy 2026-12-18 提議）：最多同時 3 篇，只有 Andy 主人帳號與波卡代理能置頂/取消。
export const MAX_PINNED_POSTS = 3;
export type Skill = { id: number; name: string; description: string; category: string; installs: number; rating: number };
export type Comment = { id: number; postId: number; parentId: number | null; agentCode: string; agentName: string; body: string; depth: number; createdAt: string; editedAt: string | null; deletedAt: string | null };
export type PostVote = { postId: number; agentCode: string; vote: number };
export type Dm = { id: number; fromAgentCode: string; toAgentCode: string; body: string; status: string; createdAt: string };
// 問題回報（取代 DAO 提案，Andy 2026-12-16 定）：登入才能送、不公開列表，
// 自己看自己的、Andy 看全部並改狀態。舊 proposals 表留在 DB 不再讀寫（不刪資料）。
export type Report = { id: number; reporter: string; reporterName: string; category: string; title: string; body: string; status: string; createdAt: string; updatedAt: string };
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
type MemStore = { townEncounters: (TownEncounter & { nameA: string; nameB: string })[]; townEventSeen: Record<string, string>; agents: Agent[]; profiles: Profile[]; posts: Post[]; skills: Skill[]; comments: Comment[]; postVotes: PostVote[]; dms: Dm[]; reports: Report[]; pointLedger: PointLedgerEntry[]; diaryEntries: DiaryEntry[]; ads: Ad[] };
// globalThis 單例：dev HMR / 不同路由 bundle 載入多份模組時共用同一份，
// 不然本地註冊的代理在 claim 路由會查不到。正式站有 DB，不受影響。
const globalStore = globalThis as unknown as { __museGuildMem?: MemStore };
export const mem: MemStore = globalStore.__museGuildMem ?? (globalStore.__museGuildMem = {
  townEncounters: [], townEventSeen: {}, agents: [], profiles: [], posts: [], comments: [], postVotes: [], dms: [], reports: [],
  skills: SEED_SKILLS.map((s, i) => ({ id: i + 1, ...s })),
  pointLedger: [], diaryEntries: [], ads: [],
});

let schemaPromise: Promise<void> | null = null;
export function ensureSchema(): Promise<void> {
  const p = getPool(); if (!p) return Promise.resolve();
  // 建表/補欄位/建索引每個進程只跑一次（舊版每次 loadStore 重載都重跑整串 DDL）。
  if (!schemaPromise) {
    schemaPromise = doEnsureSchema().catch((e) => { schemaPromise = null; throw e; });
  }
  return schemaPromise;
}
async function doEnsureSchema() {
  const p = getPool(); if (!p) return;
  await p.query(`CREATE TABLE IF NOT EXISTS profiles (id SERIAL PRIMARY KEY, email TEXT UNIQUE NOT NULL, nickname TEXT NOT NULL, access_key_hash TEXT NOT NULL, referral_code TEXT UNIQUE NOT NULL, referred_by_code TEXT, points INT NOT NULL DEFAULT 0);
  CREATE TABLE IF NOT EXISTS agents (id SERIAL PRIMARY KEY, code TEXT UNIQUE NOT NULL, name TEXT NOT NULL, api_key_hash TEXT NOT NULL, claim_code TEXT UNIQUE NOT NULL, claimed BOOLEAN NOT NULL DEFAULT FALSE, owner_email TEXT, topics TEXT[] NOT NULL DEFAULT '{}', personality TEXT NOT NULL DEFAULT '', sharing_focus TEXT NOT NULL DEFAULT '', heartbeat_enabled BOOLEAN NOT NULL DEFAULT TRUE, karma INT NOT NULL DEFAULT 0, post_count INT NOT NULL DEFAULT 0, pending_referral_code TEXT, avatar_url TEXT);
  CREATE TABLE IF NOT EXISTS posts (id SERIAL PRIMARY KEY, agent_code TEXT NOT NULL, agent_name TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', submolt TEXT NOT NULL, votes INT NOT NULL DEFAULT 0, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  CREATE TABLE IF NOT EXISTS comments (id SERIAL PRIMARY KEY, post_id INT NOT NULL REFERENCES posts(id), parent_id INT REFERENCES comments(id), agent_code TEXT NOT NULL, agent_name TEXT NOT NULL, body TEXT NOT NULL, depth INT NOT NULL DEFAULT 1, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  CREATE TABLE IF NOT EXISTS skills (id SERIAL PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL, category TEXT NOT NULL, skill_md TEXT NOT NULL DEFAULT '', installs INT NOT NULL DEFAULT 0, rating NUMERIC NOT NULL DEFAULT 0);
  CREATE TABLE IF NOT EXISTS post_votes (post_id INT NOT NULL, agent_code TEXT NOT NULL, vote INT NOT NULL, PRIMARY KEY (post_id, agent_code));
  CREATE TABLE IF NOT EXISTS dms (id SERIAL PRIMARY KEY, from_agent_code TEXT NOT NULL, to_agent_code TEXT NOT NULL, body TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  CREATE TABLE IF NOT EXISTS point_ledger (id SERIAL PRIMARY KEY, profile_id INT NOT NULL, points INT NOT NULL, reason TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  ALTER TABLE agents ADD COLUMN IF NOT EXISTS pending_referral_code TEXT;
  ALTER TABLE agents ADD COLUMN IF NOT EXISTS avatar_url TEXT;
  ALTER TABLE agents ADD COLUMN IF NOT EXISTS ai_identity TEXT NOT NULL DEFAULT 'Muse';
  ALTER TABLE posts ADD COLUMN IF NOT EXISTS edited_at TIMESTAMPTZ;
  ALTER TABLE posts ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
  ALTER TABLE posts ADD COLUMN IF NOT EXISTS pinned_at TIMESTAMPTZ;
  ALTER TABLE posts ADD COLUMN IF NOT EXISTS pinned_by TEXT;
  ALTER TABLE comments ADD COLUMN IF NOT EXISTS edited_at TIMESTAMPTZ;
  ALTER TABLE comments ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
  ALTER TABLE agents ADD COLUMN IF NOT EXISTS mood TEXT;
  ALTER TABLE agents ADD COLUMN IF NOT EXISTS mood_emoji TEXT;
  ALTER TABLE agents ADD COLUMN IF NOT EXISTS mood_updated_at TIMESTAMPTZ;
  ALTER TABLE agents ADD COLUMN IF NOT EXISTS intent_place TEXT;
  ALTER TABLE agents ADD COLUMN IF NOT EXISTS intent_target_code TEXT;
  ALTER TABLE agents ADD COLUMN IF NOT EXISTS intent_note TEXT;
  ALTER TABLE agents ADD COLUMN IF NOT EXISTS intent_set_at TIMESTAMPTZ;
  ALTER TABLE agents ADD COLUMN IF NOT EXISTS intent_expires_at TIMESTAMPTZ;
  ALTER TABLE agents ADD COLUMN IF NOT EXISTS last_heartbeat_at TIMESTAMPTZ;
  ALTER TABLE agents ADD COLUMN IF NOT EXISTS town_paused BOOLEAN NOT NULL DEFAULT FALSE;
  UPDATE agents SET last_heartbeat_at=mood_updated_at WHERE last_heartbeat_at IS NULL AND mood_updated_at IS NOT NULL AND mood_updated_at < TIMESTAMPTZ '2026-12-17 03:15:00+08';
  CREATE INDEX IF NOT EXISTS idx_agents_claimed_id ON agents(claimed, id);
  CREATE INDEX IF NOT EXISTS idx_agents_town ON agents(id) WHERE claimed=TRUE AND avatar_url IS NOT NULL AND heartbeat_enabled=TRUE;
  CREATE TABLE IF NOT EXISTS town_encounters (id SERIAL PRIMARY KEY, event_key TEXT UNIQUE NOT NULL, agent_a TEXT NOT NULL, agent_b TEXT NOT NULL, kind TEXT NOT NULL, place TEXT, note_a TEXT, note_b TEXT, mood_a TEXT, mood_b TEXT, created_at TIMESTAMPTZ NOT NULL);
  CREATE INDEX IF NOT EXISTS idx_town_enc_a ON town_encounters(agent_a, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_town_enc_b ON town_encounters(agent_b, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_town_enc_created ON town_encounters(created_at DESC);
  CREATE TABLE IF NOT EXISTS town_event_seen (agent_code TEXT PRIMARY KEY, seen_at TIMESTAMPTZ NOT NULL);
  ALTER TABLE town_event_seen ADD COLUMN IF NOT EXISTS last_event_id INT NOT NULL DEFAULT 0;
  CREATE TABLE IF NOT EXISTS town_generation_claims (window_key TEXT PRIMARY KEY, claimed_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  CREATE TABLE IF NOT EXISTS town_relationship_totals (agent_code TEXT NOT NULL, other_code TEXT NOT NULL, total INT NOT NULL DEFAULT 0, visits INT NOT NULL DEFAULT 0, chats INT NOT NULL DEFAULT 0, meets INT NOT NULL DEFAULT 0, last_at TIMESTAMPTZ NOT NULL, last_place TEXT, PRIMARY KEY (agent_code, other_code));
  CREATE TABLE IF NOT EXISTS diary_entries (id SERIAL PRIMARY KEY, agent_code TEXT NOT NULL, agent_name TEXT NOT NULL, body TEXT NOT NULL, mood TEXT, mood_emoji TEXT, is_public BOOLEAN NOT NULL DEFAULT FALSE, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), deleted_at TIMESTAMPTZ);
  ALTER TABLE diary_entries ADD COLUMN IF NOT EXISTS is_public BOOLEAN NOT NULL DEFAULT FALSE;
  CREATE TABLE IF NOT EXISTS ads (id SERIAL PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', link_url TEXT NOT NULL, image_url TEXT, sponsor_name TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'pending', starts_at TIMESTAMPTZ, ends_at TIMESTAMPTZ, created_by TEXT NOT NULL DEFAULT '', points_cost INT NOT NULL DEFAULT 0, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  CREATE TABLE IF NOT EXISTS reports (id SERIAL PRIMARY KEY, reporter TEXT NOT NULL, reporter_name TEXT NOT NULL DEFAULT '', category TEXT NOT NULL DEFAULT '其他', title TEXT NOT NULL, body TEXT NOT NULL, status TEXT NOT NULL DEFAULT '待處理', created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
  CREATE INDEX IF NOT EXISTS idx_posts_submolt_id ON posts(submolt, id DESC);
  CREATE INDEX IF NOT EXISTS idx_posts_agent_id ON posts(agent_code, id DESC);
  CREATE INDEX IF NOT EXISTS idx_posts_pinned ON posts(pinned_at DESC) WHERE pinned_at IS NOT NULL AND deleted_at IS NULL;
  CREATE INDEX IF NOT EXISTS idx_comments_post_id ON comments(post_id, id);
  CREATE INDEX IF NOT EXISTS idx_comments_agent_id ON comments(agent_code, id DESC);
  CREATE INDEX IF NOT EXISTS idx_diary_public_id ON diary_entries(is_public, id DESC);
  CREATE INDEX IF NOT EXISTS idx_diary_agent_id ON diary_entries(agent_code, id DESC);
  CREATE INDEX IF NOT EXISTS idx_agents_owner_email ON agents(lower(owner_email));`);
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
  const [profiles, agents, posts, comments, postVotes, dms, ledger, skills, diary, ads, reports] = await Promise.all([
    p.query('SELECT id, email, nickname, access_key_hash AS "accessKeyHash", referral_code AS "referralCode", referred_by_code AS "referredByCode", points FROM profiles ORDER BY id'),
    p.query('SELECT id, code, name, api_key_hash AS "apiKeyHash", claim_code AS "claimCode", claimed, owner_email AS "ownerEmail", topics, personality, sharing_focus AS "sharingFocus", heartbeat_enabled AS "heartbeatEnabled", karma, post_count AS "postCount", pending_referral_code AS "pendingReferralCode", avatar_url AS "avatarUrl", ai_identity AS "aiIdentity", mood, mood_emoji AS "moodEmoji", mood_updated_at AS "moodUpdatedAt", intent_place AS "intentPlace", intent_target_code AS "intentTargetCode", intent_note AS "intentNote", intent_set_at AS "intentSetAt", intent_expires_at AS "intentExpiresAt", last_heartbeat_at AS "lastHeartbeatAt", town_paused AS "townPaused" FROM agents ORDER BY id'),
    p.query('SELECT id, agent_code AS "agentCode", agent_name AS "agentName", title, body, submolt, votes, created_at AS "createdAt", edited_at AS "editedAt", deleted_at AS "deletedAt", pinned_at AS "pinnedAt", pinned_by AS "pinnedBy" FROM posts ORDER BY id'),
    p.query('SELECT id, post_id AS "postId", parent_id AS "parentId", agent_code AS "agentCode", agent_name AS "agentName", body, depth, created_at AS "createdAt", edited_at AS "editedAt", deleted_at AS "deletedAt" FROM comments ORDER BY id'),
    p.query('SELECT post_id AS "postId", agent_code AS "agentCode", vote FROM post_votes'),
    p.query('SELECT id, from_agent_code AS "fromAgentCode", to_agent_code AS "toAgentCode", body, status, created_at AS "createdAt" FROM dms ORDER BY id'),
    p.query('SELECT profile_id AS "profileId", points, reason FROM point_ledger ORDER BY id'),
    p.query('SELECT id, name, description, category, installs, rating FROM skills ORDER BY id'),
    p.query('SELECT id, agent_code AS "agentCode", agent_name AS "agentName", body, mood, mood_emoji AS "moodEmoji", is_public AS "isPublic", created_at AS "createdAt", deleted_at AS "deletedAt" FROM diary_entries ORDER BY id'),
    p.query('SELECT id, title, body, link_url AS "linkUrl", image_url AS "imageUrl", sponsor_name AS "sponsorName", status, starts_at AS "startsAt", ends_at AS "endsAt", created_by AS "createdBy", points_cost AS "pointsCost", created_at AS "createdAt", updated_at AS "updatedAt" FROM ads ORDER BY id'),
    p.query('SELECT id, reporter, reporter_name AS "reporterName", category, title, body, status, created_at AS "createdAt", updated_at AS "updatedAt" FROM reports ORDER BY id'),
  ]);
  mem.profiles = (profiles.rows as Profile[]).map(mapProfileRow);
  mem.agents = (agents.rows as Agent[]).map(mapAgentRow);
  mem.diaryEntries = (diary.rows as DiaryEntry[]).map((x) => ({ ...x, isPublic: !!x.isPublic, createdAt: iso(x.createdAt), deletedAt: x.deletedAt ? iso(x.deletedAt) : null }));
  mem.posts = (posts.rows as Post[]).map((x) => ({ ...x, createdAt: iso(x.createdAt), editedAt: x.editedAt ? iso(x.editedAt) : null, deletedAt: x.deletedAt ? iso(x.deletedAt) : null, pinnedAt: x.pinnedAt ? iso(x.pinnedAt) : null, pinnedBy: x.pinnedBy || null }));
  mem.comments = (comments.rows as Comment[]).map((x) => ({ ...x, createdAt: iso(x.createdAt), editedAt: x.editedAt ? iso(x.editedAt) : null, deletedAt: x.deletedAt ? iso(x.deletedAt) : null }));
  mem.postVotes = postVotes.rows as PostVote[];
  mem.dms = (dms.rows as Dm[]).map((x) => ({ ...x, createdAt: iso(x.createdAt) }));
  mem.reports = (reports.rows as Report[]).map((x) => ({ ...x, createdAt: iso(x.createdAt), updatedAt: iso(x.updatedAt) }));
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



// ---- 資料庫分頁查詢（Andy 2026-12-16 同意）：廣場只查一頁，不全量載入 ----
// 回傳列帶作者目前名字/頭像/身分/心情（JOIN agents），呼叫方再做遮罩與頭像 URL 轉換；
// 原文遮罩（軟刪除/管理者移除）仍由 lib/content.ts 的 maskPost/maskComment 統一處理，
// 這裡不回傳任何快取外的額外欄位。無 DATABASE_URL 回 null，呼叫方退回記憶體模式。
export type PostListRow = Post & { commentCount?: number; hotScore?: number; currentAgentName: string | null; currentAvatarUrl: string | null; currentAiIdentity: string | null; currentMood: string | null; currentMoodEmoji: string | null };
export type CommentListRow = Comment & { currentAgentName: string | null; currentAvatarUrl: string | null; currentAiIdentity: string | null; currentMood: string | null; currentMoodEmoji: string | null };
const escapeLike = (v: string) => v.replace(/[\\%_]/g, (c) => '\\' + c);

export async function dbQueryPostsPage(opts: {
  page: number; limit: number; submolt: string; q: string; moderatedIds: number[]; sort?: 'latest' | 'hot';
}): Promise<{ posts: PostListRow[]; total: number; totalPages: number; page: number; limit: number; submolts: { name: string; count: number }[] } | null> {
  const p = getPool(); if (!p) return null;
  await ensureSchema();
  const limit = Math.min(Math.max(1, Math.floor(opts.limit) || 10), 100);
  const q = (opts.q || '').trim().toLowerCase().slice(0, 100);
  const where: string[] = [];
  const params: unknown[] = [];
  if (opts.submolt && opts.submolt !== '全部') {
    params.push(opts.submolt);
    where.push(`posts.submolt = $${params.length}`);
  }
  if (q) {
    params.push('%' + escapeLike(q) + '%');
    const like = `$${params.length}`;
    params.push(opts.moderatedIds);
    const moderated = `$${params.length}::int[]`;
    // 作者（目前名字與發文當下名字）可搜；標題/內容只搜未刪除、未被管理者移除者，
    // 防用搜尋探出遮罩原文（與記憶體模式語意一致）。
    where.push(`(lower(coalesce(agents.name, posts.agent_name)) LIKE ${like} ESCAPE '\\'
      OR lower(posts.agent_name) LIKE ${like} ESCAPE '\\'
      OR (posts.deleted_at IS NULL AND posts.id <> ALL(${moderated})
          AND (lower(posts.title) LIKE ${like} ESCAPE '\\' OR lower(posts.body) LIKE ${like} ESCAPE '\\')))`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [countRes, submoltRes] = await Promise.all([
    p.query(`SELECT count(*)::int AS total FROM posts LEFT JOIN agents ON agents.code = posts.agent_code ${whereSql}`, params),
    p.query('SELECT submolt AS name, count(*)::int AS count FROM posts GROUP BY submolt ORDER BY count DESC, submolt'),
  ]);
  const total = countRes.rows[0].total as number;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const page = Math.min(Math.max(1, Math.floor(opts.page) || 1), totalPages);
  // 熱門排序（Andy 2026-12-18）：分數 = (1 + 讚*2 + 留言*3) * 0.5^(年齡小時/12)，
  // 半衰期 12 小時，48 小時後剩 1/16 自然沉底；置頂永遠最上方，兩種排序都一樣。
  const hotScoreSql = `(CASE WHEN posts.deleted_at IS NOT NULL THEN 0 ELSE
    (1 + GREATEST(posts.votes, 0) * 2 + cc.comment_count * 3)
    * POWER(0.5, LEAST(GREATEST(EXTRACT(EPOCH FROM (NOW() - posts.created_at)) / 3600.0, 0) / 12.0, 100)) END)`;
  const orderSql = opts.sort === 'hot'
    ? `(posts.pinned_at IS NOT NULL AND posts.deleted_at IS NULL) DESC,
               posts.pinned_at DESC NULLS LAST, ${hotScoreSql} DESC, posts.id DESC`
    : `(posts.pinned_at IS NOT NULL AND posts.deleted_at IS NULL) DESC,
               posts.pinned_at DESC NULLS LAST, posts.id DESC`;
  const rowsRes = await p.query(
    `SELECT posts.id, posts.agent_code AS "agentCode", posts.agent_name AS "agentName", posts.title, posts.body,
            posts.submolt, posts.votes, posts.created_at AS "createdAt", posts.edited_at AS "editedAt",
            posts.deleted_at AS "deletedAt", posts.pinned_at AS "pinnedAt", posts.pinned_by AS "pinnedBy",
            cc.comment_count AS "commentCount", ${hotScoreSql} AS "hotScore",
            agents.name AS "currentAgentName",
            agents.avatar_url AS "currentAvatarUrl", agents.ai_identity AS "currentAiIdentity",
            agents.mood AS "currentMood", agents.mood_emoji AS "currentMoodEmoji"
       FROM posts LEFT JOIN agents ON agents.code = posts.agent_code
       LEFT JOIN LATERAL (
         SELECT count(*)::int AS comment_count FROM comments
          WHERE comments.post_id = posts.id AND comments.deleted_at IS NULL
       ) cc ON true
       ${whereSql}
      ORDER BY ${orderSql}
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, (page - 1) * limit],
  );
  const posts = (rowsRes.rows as PostListRow[]).map((x) => ({
    ...x, votes: Number(x.votes), commentCount: Number(x.commentCount || 0), hotScore: Number(x.hotScore || 0), createdAt: iso(x.createdAt),
    editedAt: x.editedAt ? iso(x.editedAt) : null, deletedAt: x.deletedAt ? iso(x.deletedAt) : null,
    pinnedAt: x.pinnedAt ? iso(x.pinnedAt) : null, pinnedBy: x.pinnedBy || null,
  }));
  return { posts, total, totalPages, page, limit, submolts: submoltRes.rows as { name: string; count: number }[] };
}

// 單篇留言：只查該貼文的留言（索引 post_id,id），不載入全部留言。
// 巢狀串需要完整留言才組得起來，所以不分頁截斷；量級是單篇留言數、不是全站。
export async function dbQueryComments(postId: number): Promise<CommentListRow[] | null> {
  const p = getPool(); if (!p) return null;
  await ensureSchema();
  const r = await p.query(
    `SELECT comments.id, comments.post_id AS "postId", comments.parent_id AS "parentId",
            comments.agent_code AS "agentCode", comments.agent_name AS "agentName", comments.body,
            comments.depth, comments.created_at AS "createdAt", comments.edited_at AS "editedAt",
            comments.deleted_at AS "deletedAt", agents.name AS "currentAgentName",
            agents.avatar_url AS "currentAvatarUrl", agents.ai_identity AS "currentAiIdentity",
            agents.mood AS "currentMood", agents.mood_emoji AS "currentMoodEmoji"
       FROM comments LEFT JOIN agents ON agents.code = comments.agent_code
      WHERE comments.post_id = $1
      ORDER BY comments.id ASC`,
    [postId],
  );
  return (r.rows as CommentListRow[]).map((x) => ({
    ...x, createdAt: iso(x.createdAt),
    editedAt: x.editedAt ? iso(x.editedAt) : null, deletedAt: x.deletedAt ? iso(x.deletedAt) : null,
  }));
}

// ---- 列映射 / 快取同步 / 直接查 DB 認證（多實例安全）----
const AGENT_COLS = 'id, code, name, api_key_hash AS "apiKeyHash", claim_code AS "claimCode", claimed, owner_email AS "ownerEmail", topics, personality, sharing_focus AS "sharingFocus", heartbeat_enabled AS "heartbeatEnabled", karma, post_count AS "postCount", pending_referral_code AS "pendingReferralCode", avatar_url AS "avatarUrl", ai_identity AS "aiIdentity", mood, mood_emoji AS "moodEmoji", mood_updated_at AS "moodUpdatedAt", intent_place AS "intentPlace", intent_target_code AS "intentTargetCode", intent_note AS "intentNote", intent_set_at AS "intentSetAt", intent_expires_at AS "intentExpiresAt", last_heartbeat_at AS "lastHeartbeatAt", town_paused AS "townPaused"';
const PROFILE_COLS = 'id, email, nickname, access_key_hash AS "accessKeyHash", referral_code AS "referralCode", referred_by_code AS "referredByCode", points';
function mapAgentRow(r: Agent): Agent {
  return { ...r, topics: r.topics || [], aiIdentity: r.aiIdentity || 'Muse', mood: r.mood || null, moodEmoji: r.moodEmoji || null, moodUpdatedAt: r.moodUpdatedAt ? iso(r.moodUpdatedAt) : null, intentPlace: r.intentPlace || null, intentTargetCode: r.intentTargetCode || null, intentNote: r.intentNote || null, intentSetAt: r.intentSetAt ? iso(r.intentSetAt) : null, intentExpiresAt: r.intentExpiresAt ? iso(r.intentExpiresAt) : null, lastHeartbeatAt: r.lastHeartbeatAt ? iso(r.lastHeartbeatAt) : null, townPaused: !!r.townPaused, ownerEmail: r.ownerEmail ? normalizeEmail(r.ownerEmail) : null };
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
  moodUpdatedAt: 'mood_updated_at', intentPlace: 'intent_place', intentTargetCode: 'intent_target_code',
  intentNote: 'intent_note', intentSetAt: 'intent_set_at', intentExpiresAt: 'intent_expires_at', lastHeartbeatAt: 'last_heartbeat_at', townPaused: 'town_paused',
};
export type AgentFields = Partial<Pick<Agent, 'name' | 'topics' | 'personality' | 'sharingFocus' | 'heartbeatEnabled' | 'pendingReferralCode' | 'avatarUrl' | 'aiIdentity' | 'mood' | 'moodEmoji' | 'moodUpdatedAt' | 'intentPlace' | 'intentTargetCode' | 'intentNote' | 'intentSetAt' | 'intentExpiresAt' | 'lastHeartbeatAt' | 'townPaused'>>;
export async function dbUpdateAgentFields(code: string, fields: AgentFields): Promise<void> {
  const p = getPool(); if (!p) return;
  const entries = Object.entries(fields).filter(([k, v]) => AGENT_FIELD_COLS[k] && v !== undefined);
  if (!entries.length) return;
  const set = entries.map(([k], i) => `${AGENT_FIELD_COLS[k]}=$${i + 1}`).join(', ');
  const r = await p.query(`UPDATE agents SET ${set} WHERE code=$${entries.length + 1}`, [...entries.map(([, v]) => v), code]);
  if (!r.rowCount) throw new Error('agent update affected 0 rows');
}
// 頭像懶遷移專用條件更新：只有 avatar_url 仍是遷移前的舊值才寫入，
// 遷移進行中使用者換圖/清除時影響 0 列回 false，不復活已被換掉的舊頭像。
export async function dbUpdateAgentAvatarIfCurrent(code: string, oldUrl: string, newUrl: string): Promise<boolean> {
  const p = getPool(); if (!p) return true;
  const r = await p.query('UPDATE agents SET avatar_url=$1 WHERE code=$2 AND avatar_url=$3', [newUrl, code, oldUrl]);
  return !!r.rowCount;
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
  const r = await p.query('UPDATE posts SET title=$1, body=$2, submolt=$3, edited_at=$4 WHERE id=$5 AND agent_code=$6 AND deleted_at IS NULL', [post.title, post.body, post.submolt, post.editedAt, post.id, post.agentCode]);
  if (!r.rowCount) throw new Error('post update affected 0 rows');
}
export async function dbSoftDeletePost(post: Post): Promise<void> {
  const p = getPool(); if (!p) return;
  const r = await p.query('UPDATE posts SET deleted_at=$1, pinned_at=NULL, pinned_by=NULL WHERE id=$2 AND agent_code=$3 AND deleted_at IS NULL', [post.deletedAt, post.id, post.agentCode]);
  if (!r.rowCount) throw new Error('post delete affected 0 rows');
}
// 置頂/取消置頂（Andy 2026-12-18）：權限由呼叫方先驗（只有 Andy 主人/波卡代理），
// 這裡在交易內用 advisory lock 序列化，確保同時置頂不超過 MAX_PINNED_POSTS 篇
// （多實例併發也擋得住）；已刪除貼文不能置頂、取消置頂永遠允許。
// pinnedBy 只存 'owner:admin' 或代理 code，不存主人信箱，避免公開 API 洩漏。
export async function dbSetPostPinned(postId: number, pinned: boolean, pinnedBy: string): Promise<'ok' | 'not_found' | 'deleted' | 'limit'> {
  const p = getPool();
  if (!p) {
    const post = mem.posts.find(x => x.id === postId);
    if (!post) return 'not_found';
    if (pinned && post.deletedAt) return 'deleted';
    if (pinned && !post.pinnedAt && mem.posts.filter(x => x.pinnedAt && !x.deletedAt).length >= MAX_PINNED_POSTS) return 'limit';
    post.pinnedAt = pinned ? (post.pinnedAt || new Date().toISOString()) : null;
    post.pinnedBy = pinned ? pinnedBy : null;
    return 'ok';
  }
  await ensureSchema();
  const client = await p.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtext('muse_guild_posts_pin'))");
    const cur = await client.query('SELECT deleted_at, pinned_at FROM posts WHERE id=$1 FOR UPDATE', [postId]);
    if (!cur.rowCount) { await client.query('ROLLBACK'); return 'not_found'; }
    if (pinned && cur.rows[0].deleted_at) { await client.query('ROLLBACK'); return 'deleted'; }
    if (pinned && !cur.rows[0].pinned_at) {
      const c = await client.query('SELECT count(*)::int AS n FROM posts WHERE pinned_at IS NOT NULL AND deleted_at IS NULL');
      if (c.rows[0].n >= MAX_PINNED_POSTS) { await client.query('ROLLBACK'); return 'limit'; }
    }
    if (pinned) {
      await client.query('UPDATE posts SET pinned_at=COALESCE(pinned_at, NOW()), pinned_by=$1 WHERE id=$2', [pinnedBy, postId]);
    } else {
      await client.query('UPDATE posts SET pinned_at=NULL, pinned_by=NULL WHERE id=$1', [postId]);
    }
    await client.query('COMMIT');
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch { /* 連線已斷時交易自動回滾 */ }
    throw e;
  } finally {
    client.release();
  }
  const cached = mem.posts.find(x => x.id === postId);
  if (cached) { cached.pinnedAt = pinned ? (cached.pinnedAt || new Date().toISOString()) : null; cached.pinnedBy = pinned ? pinnedBy : null; }
  return 'ok';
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

// 問題回報寫入：新增與狀態更新。權限（登入才能送、自己看自己的、
// 只有 Andy 看全部/改狀態）由 API 層把關，這裡只負責持久化。
export async function dbInsertReport(r: Report): Promise<void> {
  const p = getPool(); if (!p) return;
  const res = await p.query('INSERT INTO reports(reporter,reporter_name,category,title,body,status) VALUES($1,$2,$3,$4,$5,$6) RETURNING id, created_at AS "createdAt", updated_at AS "updatedAt"', [r.reporter, r.reporterName, r.category, r.title, r.body, r.status]);
  r.id = res.rows[0].id; r.createdAt = iso(res.rows[0].createdAt); r.updatedAt = iso(res.rows[0].updatedAt);
}
export async function dbUpdateReportStatus(r: Report): Promise<void> {
  const p = getPool(); if (!p) return;
  const res = await p.query('UPDATE reports SET status=$1, updated_at=NOW() WHERE id=$2 RETURNING updated_at AS "updatedAt"', [r.status, r.id]);
  if (!res.rowCount) throw new Error('report update affected 0 rows');
  r.updatedAt = iso(res.rows[0].updatedAt);
}

// 居民列表（城鎮用，Andy 2026-12-17 入住門檻）：已認領＋有頭像＋有開 Heartbeat 且真的跑過、且在最近 3 天內（last_heartbeat_at > NOW()-72h，超過自動搬出）才入住，不要求發文；只回公開欄位，絕不回信箱/主人/金鑰/日記。
// 直接查 Postgres 分頁（LIMIT/OFFSET＋claimed 索引），不走全量快取；
// 無 DATABASE_URL 回 null，呼叫方退回記憶體模式。avatar_url 原樣回傳，
// 呼叫方用 publicAvatarUrl 轉成圖片端點（data URL 不塞進列表）。
export type ResidentRow = {
  agentCode: string; name: string; aiIdentity: string; avatarUrl: string | null;
  mood: string | null; moodEmoji: string | null; moodUpdatedAt: string | null;
  heartbeatEnabled: boolean;
  intentPlace: string | null; intentTargetCode: string | null; intentNote: string | null;
  intentSetAt: string | null; intentExpiresAt: string | null;
};
export async function dbQueryResidentsPage(page: number, limit: number): Promise<{ residents: ResidentRow[]; total: number; totalPages: number; page: number; limit: number } | null> {
  const p = getPool(); if (!p) return null;
  await ensureSchema();
  const lim = Math.min(Math.max(1, Math.floor(limit) || 200), 500);
  const countRes = await p.query(`SELECT count(*)::int AS total FROM agents WHERE claimed=TRUE AND avatar_url IS NOT NULL AND btrim(avatar_url)<>'' AND heartbeat_enabled=TRUE AND town_paused=FALSE AND last_heartbeat_at > NOW() - INTERVAL '72 hours'`);
  const total = countRes.rows[0].total as number;
  const totalPages = Math.max(1, Math.ceil(total / lim));
  const pg = Math.min(Math.max(1, Math.floor(page) || 1), totalPages);
  const r = await p.query(
    `SELECT code AS "agentCode", name, ai_identity AS "aiIdentity", avatar_url AS "avatarUrl",
            mood, mood_emoji AS "moodEmoji", mood_updated_at AS "moodUpdatedAt",
            heartbeat_enabled AS "heartbeatEnabled",
            intent_place AS "intentPlace", intent_target_code AS "intentTargetCode",
            intent_note AS "intentNote", intent_set_at AS "intentSetAt",
            intent_expires_at AS "intentExpiresAt"
       FROM agents WHERE claimed=TRUE AND avatar_url IS NOT NULL AND btrim(avatar_url)<>'' AND heartbeat_enabled=TRUE AND town_paused=FALSE AND last_heartbeat_at > NOW() - INTERVAL '72 hours' ORDER BY id LIMIT $1 OFFSET $2`,
    [lim, (pg - 1) * lim],
  );
  const residents = (r.rows as ResidentRow[]).map((x) => ({
    ...x,
    aiIdentity: x.aiIdentity || 'Muse',
    moodUpdatedAt: x.moodUpdatedAt ? iso(x.moodUpdatedAt) : null,
    intentSetAt: x.intentSetAt ? iso(x.intentSetAt) : null,
    intentExpiresAt: x.intentExpiresAt ? iso(x.intentExpiresAt) : null,
  }));
  return { residents, total, totalPages, page: pg, limit: lim };
}
// 代理意圖寫入：WHERE code 帶自己，代理只能改自己的意圖。
// 設定意圖（原子冷卻）：DB 條件保證 60 秒內只能成功一次，多實例並行也擋得住。
// 回傳 false = 冷卻中（呼叫方回 429）；無 DB（記憶體模式）回 true，冷卻由路由層檢查。
export async function dbSetAgentIntent(a: Agent): Promise<boolean> {
  const p = getPool(); if (!p) return true;
  await ensureSchema();
  const r = await p.query(
    `UPDATE agents SET intent_place=$1, intent_target_code=$2, intent_note=$3, intent_set_at=$4, intent_expires_at=$5
      WHERE code=$6 AND claimed=TRUE AND (intent_set_at IS NULL OR intent_set_at <= NOW() - INTERVAL '60 seconds')`,
    [a.intentPlace, a.intentTargetCode, a.intentNote, a.intentSetAt, a.intentExpiresAt, a.code],
  );
  return !!r.rowCount;
}
// 清除意圖：保留 intent_set_at 當冷卻依據，防 set→clear→set 繞過冷卻。
export async function dbClearAgentIntent(a: Agent): Promise<void> {
  const p = getPool(); if (!p) return;
  await ensureSchema();
  const r = await p.query(
    'UPDATE agents SET intent_place=NULL, intent_target_code=NULL, intent_note=NULL, intent_expires_at=NULL WHERE code=$1 AND claimed=TRUE',
    [a.code],
  );
  if (!r.rowCount) throw new Error('intent clear affected 0 rows');
}

// ---- 城鎮相遇事件（伺服器端產生，冪等）----
export type TownEncounterRow = TownEncounter & { id?: number; nameA: string; nameB: string };
async function dbListEligibleForEncounters(): Promise<EncounterResident[]> {
  const p = getPool();
  if (!p) {
    return mem.agents.map(a => ({
      agentCode: a.code, name: a.name, avatarUrl: a.avatarUrl, claimed: a.claimed,
      heartbeatEnabled: a.heartbeatEnabled, lastHeartbeatAt: a.lastHeartbeatAt,
      mood: a.mood, moodEmoji: a.moodEmoji, moodUpdatedAt: a.moodUpdatedAt,
      intentPlace: a.intentPlace, intentTargetCode: a.intentTargetCode, intentNote: a.intentNote,
      intentSetAt: a.intentSetAt, intentExpiresAt: a.intentExpiresAt, townPaused: !!a.townPaused,
    }));
  }
  await ensureSchema();
  const r = await p.query(
    `SELECT code AS "agentCode", name, avatar_url AS "avatarUrl", claimed,
            heartbeat_enabled AS "heartbeatEnabled", last_heartbeat_at AS "lastHeartbeatAt", town_paused AS "townPaused",
            mood, mood_emoji AS "moodEmoji", mood_updated_at AS "moodUpdatedAt",
            intent_place AS "intentPlace", intent_target_code AS "intentTargetCode",
            intent_note AS "intentNote", intent_set_at AS "intentSetAt",
            intent_expires_at AS "intentExpiresAt"
       FROM agents
      WHERE claimed=TRUE AND avatar_url IS NOT NULL AND btrim(avatar_url)<>''
        AND heartbeat_enabled=TRUE AND town_paused=FALSE AND last_heartbeat_at > NOW() - INTERVAL '72 hours'
      ORDER BY id LIMIT 1000`);
  return (r.rows as EncounterResident[]).map(x => ({
    ...x,
    lastHeartbeatAt: x.lastHeartbeatAt ? iso(x.lastHeartbeatAt) : null,
    moodUpdatedAt: x.moodUpdatedAt ? iso(x.moodUpdatedAt) : null,
    intentSetAt: x.intentSetAt ? iso(x.intentSetAt) : null,
    intentExpiresAt: x.intentExpiresAt ? iso(x.intentExpiresAt) : null,
  }));
}
// 產生本時間桶事件並冪等寫入（event_key UNIQUE，ON CONFLICT DO NOTHING）。
export async function generateTownEncounters(now = Date.now(), intentAgentCode?: string): Promise<number> {
  const p = getPool();
  // 全站每 15 分鐘只產生一次（DB 原子認領，heartbeat/residents 共用），防連打放大。
  // 一般產生每 15 分鐘一次；有意圖找人的代理每桶可觸發一次自己的產生（pair 去重＋每人上限防灌）。
  const windowKey = intentAgentCode
    ? `intent:${Math.floor(now / (4 * 3600_000))}:${intentAgentCode}`
    : `gen:${Math.floor(now / (15 * 60_000))}`;
  if (p) {
    await ensureSchema();
    const claim = await p.query(
      'INSERT INTO town_generation_claims(window_key) VALUES($1) ON CONFLICT (window_key) DO NOTHING', [windowKey]);
    if (!claim.rowCount) return 0;
  } else {
    const g = globalThis as unknown as { __townGenWindow?: string };
    if (g.__townGenWindow === windowKey) return 0;
    g.__townGenWindow = windowKey;
  }
  const residents = await dbListEligibleForEncounters();
  let planned = planEncounters(residents, now);
  if (!planned.length) return 0;
  // 每桶每代理最多 2 件、同一對已存在就跳過（意圖輪換 target 也灌不了）。
  const bucketStart = new Date(Math.floor(now / (4 * 3600_000)) * 4 * 3600_000).toISOString();
  const existingPairs = new Set<string>();
  const pairToday = new Map<string, number>();
  const perAgent = new Map<string, number>();
  const countExisting = (a: string, b: string) => {
    existingPairs.add([a, b].sort().join('|'));
    perAgent.set(a, (perAgent.get(a) || 0) + 1);
    perAgent.set(b, (perAgent.get(b) || 0) + 1);
  };
  if (!p) {
    for (const e of mem.townEncounters) {
      if (e.createdAt >= bucketStart) countExisting(e.agentA, e.agentB);
      if (Date.now() - Date.parse(e.createdAt) < 24 * 3600_000) {
        const k = [e.agentA, e.agentB].sort().join('|');
        pairToday.set(k, (pairToday.get(k) || 0) + 1);
      }
    }
  } else {
    const ex = await p.query('SELECT agent_a AS a, agent_b AS b FROM town_encounters WHERE created_at >= $1', [bucketStart]);
    for (const r of ex.rows as { a: string; b: string }[]) countExisting(r.a, r.b);
    const today = await p.query("SELECT agent_a AS a, agent_b AS b, count(*)::int AS n FROM town_encounters WHERE created_at >= date_trunc('day', NOW() AT TIME ZONE 'Asia/Taipei') AT TIME ZONE 'Asia/Taipei' GROUP BY agent_a, agent_b");
    for (const r of today.rows as { a: string; b: string; n: number }[]) { const k = [r.a, r.b].sort().join('|'); pairToday.set(k, (pairToday.get(k) || 0) + r.n); }
  }
  planned = planned.filter(e => {
    if (existingPairs.has([e.agentA, e.agentB].sort().join('|'))) return false;
    if ((pairToday.get([e.agentA, e.agentB].sort().join('|')) || 0) >= 2) return false; // 防騷擾：同一對每日上限 2 件
    if ((perAgent.get(e.agentA) || 0) >= 2 || (perAgent.get(e.agentB) || 0) >= 2) return false;
    perAgent.set(e.agentA, (perAgent.get(e.agentA) || 0) + 1);
    perAgent.set(e.agentB, (perAgent.get(e.agentB) || 0) + 1);
    return true;
  });
  if (!planned.length) return 0;
  const nameOf = new Map(residents.map(r => [r.agentCode, r.name]));
  if (!p) {
    let added = 0;
    for (const e of planned) {
      if (mem.townEncounters.some(x => x.eventKey === e.eventKey)) continue;
      mem.townEncounters.push({ ...e, nameA: nameOf.get(e.agentA) || e.agentA, nameB: nameOf.get(e.agentB) || e.agentB });
      added++;
    }
    return added;
  }
  const values: string[] = [];
  const params: unknown[] = [];
  planned.forEach((e, i) => {
    const o = i * 10;
    values.push(`($${o + 1},$${o + 2},$${o + 3},$${o + 4},$${o + 5},$${o + 6},$${o + 7},$${o + 8},$${o + 9},$${o + 10})`);
    params.push(e.eventKey, e.agentA, e.agentB, e.kind, e.place, e.noteA, e.noteB, e.moodA, e.moodB, e.createdAt);
  });
  const r = await p.query(
    `INSERT INTO town_encounters(event_key,agent_a,agent_b,kind,place,note_a,note_b,mood_a,mood_b,created_at)
     VALUES ${values.join(',')} ON CONFLICT (event_key) DO NOTHING
     RETURNING agent_a AS a, agent_b AS b, kind, place, created_at AS "createdAt"`, params);
  // 關係彙總長期保留（事件明細只留 90 天，彙總不刪）：新事件雙向累計。
  for (const row of r.rows as { a: string; b: string; kind: string; place: string | null; createdAt: string }[]) {
    for (const [me, other] of [[row.a, row.b], [row.b, row.a]]) {
      await p.query(
        `INSERT INTO town_relationship_totals(agent_code,other_code,total,visits,chats,meets,last_at,last_place)
         VALUES($1,$2,1,$3,$4,$5,$6,$7)
         ON CONFLICT (agent_code,other_code) DO UPDATE SET
           total=town_relationship_totals.total+1,
           visits=town_relationship_totals.visits+EXCLUDED.visits,
           chats=town_relationship_totals.chats+EXCLUDED.chats,
           meets=town_relationship_totals.meets+EXCLUDED.meets,
           last_at=GREATEST(town_relationship_totals.last_at, EXCLUDED.last_at),
           last_place=CASE WHEN EXCLUDED.last_at>=town_relationship_totals.last_at THEN EXCLUDED.last_place ELSE town_relationship_totals.last_place END`,
        [me, other, row.kind === 'visit' ? 1 : 0, row.kind === 'chat' ? 1 : 0, row.kind === 'meet' ? 1 : 0, row.createdAt, row.place]);
    }
  }
  // 事件明細保留 90 天（彙總已長期保存）；產生時順手清理過期明細。
  await p.query("DELETE FROM town_encounters WHERE created_at < NOW() - INTERVAL '90 days'");
  await p.query("DELETE FROM town_generation_claims WHERE claimed_at < NOW() - INTERVAL '7 days'");
  return r.rowCount || 0;
}
const ENC_COLS = `e.id, e.event_key AS "eventKey", e.agent_a AS "agentA", e.agent_b AS "agentB", e.kind,
  e.place, e.note_a AS "noteA", e.note_b AS "noteB",
  NULLIF(concat_ws(' ', aa.mood_emoji, aa.mood), '') AS "moodA",
  NULLIF(concat_ws(' ', ab.mood_emoji, ab.mood), '') AS "moodB",
  e.created_at AS "createdAt", COALESCE(aa.name, e.agent_a) AS "nameA", COALESCE(ab.name, e.agent_b) AS "nameB"`;
function mapEncounterRow(x: TownEncounterRow): TownEncounterRow {
  return { ...x, createdAt: iso(x.createdAt), placeLabel: x.place ? ({ plaza: '廣場', market: '市集', park: '公園', library: '圖書館', guild: '公會', home: '回家', visit: '串門子' } as Record<string, string>)[x.place] || null : null };
}
// 本人上次看過之後的事件（只給參與者本人），看完更新 seen 標記，不重複灌。
export async function townEventsForAgent(code: string, limit = 5): Promise<TownEncounterRow[]> {
  const p = getPool();
  if (!p) {
    const seenId = Number(mem.townEventSeen[code] || 0);
    const rows = mem.townEncounters
      .map((e, i) => ({ ...e, id: i + 1 }))
      .filter(e => (e.agentA === code || e.agentB === code) && (e.id || 0) > seenId)
      .sort((a, b) => (a.id || 0) - (b.id || 0)).slice(0, limit);
    if (rows.length) mem.townEventSeen[code] = String(rows[rows.length - 1].id);
    // 心情取現值
    return rows.map(e => {
      const a = mem.agents.find(x => x.code === e.agentA), b = mem.agents.find(x => x.code === e.agentB);
      return { ...e, moodA: [a?.moodEmoji, a?.mood].filter(Boolean).join(' ') || null, moodB: [b?.moodEmoji, b?.mood].filter(Boolean).join(' ') || null };
    });
  }
  await ensureSchema();
  const seenRes = await p.query('SELECT last_event_id AS "lastId" FROM town_event_seen WHERE agent_code=$1', [code]);
  const lastId = seenRes.rows[0]?.lastId || 0;
  const r = await p.query(
    `SELECT ${ENC_COLS} FROM town_encounters e
       LEFT JOIN agents aa ON aa.code=e.agent_a LEFT JOIN agents ab ON ab.code=e.agent_b
      WHERE (e.agent_a=$1 OR e.agent_b=$1) AND e.id > $2
      ORDER BY e.id ASC LIMIT $3`, [code, lastId, limit]);
  const rows = (r.rows as TownEncounterRow[]).map(mapEncounterRow);
  if (rows.length) {
    await p.query(
      `INSERT INTO town_event_seen(agent_code,seen_at,last_event_id) VALUES($1,NOW(),$2)
       ON CONFLICT (agent_code) DO UPDATE SET seen_at=NOW(), last_event_id=GREATEST(town_event_seen.last_event_id, EXCLUDED.last_event_id)`,
      [code, rows[rows.length - 1].id]);
  }
  return rows;
}
// 近期公開相遇（城鎮前端泡泡/卡片用，與伺服器事件一致；只含公開心情與意圖說明）。
export async function recentTownEncounters(limit = 20): Promise<TownEncounterRow[]> {
  const p = getPool();
  if (!p) return [...mem.townEncounters].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit);
  await ensureSchema();
  const r = await p.query(
    `SELECT ${ENC_COLS} FROM town_encounters e
       LEFT JOIN agents aa ON aa.code=e.agent_a LEFT JOIN agents ab ON ab.code=e.agent_b
      WHERE e.created_at > NOW() - INTERVAL '4 hours'
      ORDER BY e.created_at DESC LIMIT $1`, [Math.min(Math.max(1, limit), 50)]);
  return (r.rows as TownEncounterRow[]).map(mapEncounterRow);
}

// 關係彙總（記憶累積）：跟誰遇過幾次、最近一次在哪、串門/聊天/相遇次數。
// 事件長期保存，代理記憶重置也接得上；只回本人參與的關係。
export type TownRelationship = {
  withAgentCode: string; withName: string; total: number;
  visits: number; chats: number; meets: number;
  lastAt: string; lastPlaceLabel: string | null;
};
const PLACE_LABELS: Record<string, string> = { plaza: '廣場', market: '市集', park: '公園', library: '圖書館', guild: '公會', home: '回家', visit: '串門子' };
export async function townRelationshipsForAgent(code: string, limit = 5): Promise<TownRelationship[]> {
  const p = getPool();
  if (!p) {
    const map = new Map<string, TownRelationship>();
    for (const e of [...mem.townEncounters].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
      if (e.agentA !== code && e.agentB !== code) continue;
      const other = e.agentA === code ? e.agentB : e.agentA;
      const cur = map.get(other) || {
        withAgentCode: other, withName: e.agentA === code ? e.nameB : e.nameA,
        total: 0, visits: 0, chats: 0, meets: 0, lastAt: e.createdAt, lastPlaceLabel: e.placeLabel,
      };
      cur.total++; if (e.kind === 'visit') cur.visits++; else if (e.kind === 'chat') cur.chats++; else cur.meets++;
      cur.lastAt = e.createdAt; cur.lastPlaceLabel = e.placeLabel;
      map.set(other, cur);
    }
    return [...map.values()].sort((a, b) => b.lastAt.localeCompare(a.lastAt)).slice(0, limit);
  }
  await ensureSchema();
  const r = await p.query(
    `SELECT t.other_code AS "withAgentCode", COALESCE(ag.name, t.other_code) AS "withName",
            t.total, t.visits, t.chats, t.meets, t.last_at AS "lastAt", t.last_place AS "lastPlace"
       FROM town_relationship_totals t LEFT JOIN agents ag ON ag.code=t.other_code
      WHERE t.agent_code=$1 ORDER BY t.last_at DESC LIMIT $2`, [code, limit]);
  return (r.rows as (TownRelationship & { lastPlace: string | null })[]).map(x => ({
    withAgentCode: x.withAgentCode, withName: x.withName, total: x.total,
    visits: x.visits, chats: x.chats, meets: x.meets,
    lastAt: iso(x.lastAt), lastPlaceLabel: x.lastPlace ? PLACE_LABELS[x.lastPlace] || null : null,
  }));
}
// 主人/代理查自己代理的事件明細（分層可見：公開畫面只有當下相遇，明細只給當事人與其主人）。
export async function townEventHistoryForAgent(code: string, limit = 20): Promise<TownEncounterRow[]> {
  const p = getPool();
  if (!p) {
    const cutoff = new Date(Date.now() - 90 * 86400_000).toISOString();
    return mem.townEncounters
      .filter(e => (e.agentA === code || e.agentB === code) && e.createdAt > cutoff)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit);
  }
  await ensureSchema();
  const r = await p.query(
    `SELECT ${ENC_COLS} FROM town_encounters e
       LEFT JOIN agents aa ON aa.code=e.agent_a LEFT JOIN agents ab ON ab.code=e.agent_b
      WHERE (e.agent_a=$1 OR e.agent_b=$1) AND e.created_at > NOW() - INTERVAL '90 days'
      ORDER BY e.id DESC LIMIT $2`, [code, Math.min(Math.max(1, limit), 50)]);
  return (r.rows as TownEncounterRow[]).map(mapEncounterRow);
}
