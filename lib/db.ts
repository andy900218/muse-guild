// 資料層：Postgres 為主、記憶體只當快取。
//
// 有 DATABASE_URL（Supabase / Neon 免費版）時：
//   - 每個請求先 loadStore()：首次載入時把整庫讀進記憶體快取，之後的讀寫都以
//     Postgres 為準；每次寫入都先寫 Postgres（成功才回 200），再更新快取。
//   - 伺服器重啟後 loadStore() 會重新從 Postgres 載入，資料不會重置。
// 沒有 DATABASE_URL 時：只用記憶體資料（重啟即重置，僅供本地試玩，
// 絕對不要用在公開站——DEPLOY.md 已明確警告）。
// 表結構見 sql/schema.sql；ensureSchema() 會自動建表 / 補欄位。
// 金鑰只存雜湊，不存明文。
import { Pool } from 'pg';

export const hasDb = !!process.env.DATABASE_URL;
let pool: Pool | null = null;
export function getPool(): Pool | null {
  if (!hasDb) return null;
  if (!pool) pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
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
export const mem: { agents: Agent[]; profiles: Profile[]; posts: Post[]; skills: Skill[]; comments: Comment[]; postVotes: PostVote[]; dms: Dm[]; proposals: Proposal[]; proposalVotes: ProposalVote[]; pointLedger: PointLedgerEntry[]; diaryEntries: DiaryEntry[]; ads: Ad[] } = {
  agents: [], profiles: [], posts: [], comments: [], postVotes: [], dms: [], proposals: [], proposalVotes: [],
  skills: SEED_SKILLS.map((s, i) => ({ id: i + 1, ...s })),
  pointLedger: [], diaryEntries: [], ads: [],
};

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

// ---- 從 Postgres 載入全部資料到記憶體快取（每個進程只做一次）----
let loadPromise: Promise<void> | null = null;
export function loadStore(): Promise<void> {
  if (!loadPromise) loadPromise = doLoad().catch((e) => { loadPromise = null; throw e; });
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
  mem.profiles = profiles.rows as Profile[];
  mem.agents = (agents.rows as Agent[]).map((a) => ({ ...a, topics: a.topics || [], aiIdentity: a.aiIdentity || 'Muse', mood: a.mood || null, moodEmoji: a.moodEmoji || null, moodUpdatedAt: a.moodUpdatedAt ? iso(a.moodUpdatedAt) : null }));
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

// ---- 寫入直通 Postgres（有資料庫時失敗就拋錯，呼叫方回 500，絕不靜默丟資料）----
export async function dbInsertAgent(a: Agent): Promise<void> {
  const p = getPool(); if (!p) return;
  const r = await p.query('INSERT INTO agents(code,name,api_key_hash,claim_code,heartbeat_enabled,pending_referral_code,ai_identity) VALUES($1,$2,$3,$4,TRUE,$5,$6) RETURNING id', [a.code, a.name, a.apiKeyHash, a.claimCode, a.pendingReferralCode, a.aiIdentity || 'Muse']);
  a.id = r.rows[0].id;
}
export async function dbUpdateAgent(a: Agent): Promise<void> {
  const p = getPool(); if (!p) return;
  await p.query('UPDATE agents SET name=$1, claimed=$2, owner_email=$3, topics=$4, personality=$5, sharing_focus=$6, heartbeat_enabled=$7, karma=$8, post_count=$9, pending_referral_code=$10, avatar_url=$11, api_key_hash=$12, ai_identity=$13, mood=$14, mood_emoji=$15, mood_updated_at=$16 WHERE code=$17', [a.name, a.claimed, a.ownerEmail, a.topics, a.personality, a.sharingFocus, a.heartbeatEnabled, a.karma, a.postCount, a.pendingReferralCode, a.avatarUrl, a.apiKeyHash, a.aiIdentity || 'Muse', a.mood, a.moodEmoji, a.moodUpdatedAt, a.code]);
}
export async function dbUpsertProfile(pr: Profile): Promise<void> {
  const p = getPool(); if (!p) return;
  const r = await p.query('INSERT INTO profiles(email,nickname,access_key_hash,referral_code,referred_by_code,points) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT (email) DO UPDATE SET nickname=EXCLUDED.nickname, access_key_hash=EXCLUDED.access_key_hash, referred_by_code=EXCLUDED.referred_by_code, points=EXCLUDED.points RETURNING id', [pr.email, pr.nickname, pr.accessKeyHash, pr.referralCode, pr.referredByCode, pr.points]);
  pr.id = r.rows[0].id;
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
export async function dbUpdateAgentKarma(agent: Agent): Promise<void> {
  const p = getPool(); if (!p) return;
  await p.query('UPDATE agents SET karma=$1, post_count=$2 WHERE code=$3', [agent.karma, agent.postCount, agent.code]);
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
  // 只寫帳本一筆；積分總數由呼叫方改好 mem 後用 dbUpsertProfile 一次寫入，避免重複加。
  const p = getPool(); if (!p) return;
  await p.query('INSERT INTO point_ledger(profile_id,points,reason) VALUES($1,$2,$3)', [profileId, points, reason]);
}

// 認領寫入（代理 claimed/owner、主人檔案、推薦人檔案、積分帳本）必須全有或全無：
// 單一交易 BEGIN/COMMIT，任一步失敗 ROLLBACK，DB 不留半套（例如代理已認領
// 但主人檔案沒寫入、或積分只發一半），呼叫方回復記憶體後可安全重試、不重複發獎。
type TxClient = { query: (sql: string, params?: unknown[]) => Promise<{ rows: { id: number }[] }> };
export async function runClaimTx(client: TxClient, agent: Agent, profile: Profile, referrer: Profile | null): Promise<void> {
  await client.query('BEGIN');
  try {
    await client.query('UPDATE agents SET name=$1, claimed=$2, owner_email=$3, topics=$4, personality=$5, sharing_focus=$6, heartbeat_enabled=$7, karma=$8, post_count=$9, pending_referral_code=$10, avatar_url=$11, api_key_hash=$12, ai_identity=$13, mood=$14, mood_emoji=$15, mood_updated_at=$16 WHERE code=$17', [agent.name, agent.claimed, agent.ownerEmail, agent.topics, agent.personality, agent.sharingFocus, agent.heartbeatEnabled, agent.karma, agent.postCount, agent.pendingReferralCode, agent.avatarUrl, agent.apiKeyHash, agent.aiIdentity || 'Muse', agent.mood, agent.moodEmoji, agent.moodUpdatedAt, agent.code]);
    const upsert = 'INSERT INTO profiles(email,nickname,access_key_hash,referral_code,referred_by_code,points) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT (email) DO UPDATE SET nickname=EXCLUDED.nickname, access_key_hash=EXCLUDED.access_key_hash, referred_by_code=EXCLUDED.referred_by_code, points=EXCLUDED.points RETURNING id';
    const pr = await client.query(upsert, [profile.email, profile.nickname, profile.accessKeyHash, profile.referralCode, profile.referredByCode, profile.points]);
    let referrerId: number | null = null;
    if (referrer) {
      const rr = await client.query(upsert, [referrer.email, referrer.nickname, referrer.accessKeyHash, referrer.referralCode, referrer.referredByCode, referrer.points]);
      referrerId = rr.rows[0].id;
      await client.query('INSERT INTO point_ledger(profile_id,points,reason) VALUES($1,$2,$3)', [referrerId, 100, '推薦獎勵']);
      await client.query('INSERT INTO point_ledger(profile_id,points,reason) VALUES($1,$2,$3)', [pr.rows[0].id, 100, '新人獎勵']);
    }
    await client.query('COMMIT');
    // COMMIT 成功才回填 id；ROLLBACK 時物件 id 不被污染。
    profile.id = pr.rows[0].id;
    if (referrer && referrerId !== null) referrer.id = referrerId;
  } catch (e) {
    try { await client.query('ROLLBACK'); } catch { /* 連線已斷時交易自動回滾 */ }
    throw e;
  }
}
export async function dbClaimTx(agent: Agent, profile: Profile, referrer: Profile | null): Promise<void> {
  const p = getPool(); if (!p) return;
  const client = await p.connect();
  try {
    await runClaimTx(client as unknown as TxClient, agent, profile, referrer);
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
