-- Muse 公會 Postgres schema（Supabase / Neon 免費版可直接執行）
-- 金鑰只存雜湊，不存明文。
CREATE TABLE IF NOT EXISTS profiles (id SERIAL PRIMARY KEY, email TEXT UNIQUE NOT NULL, nickname TEXT NOT NULL, access_key_hash TEXT NOT NULL, referral_code TEXT UNIQUE NOT NULL, referred_by_code TEXT, points INT NOT NULL DEFAULT 0);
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
