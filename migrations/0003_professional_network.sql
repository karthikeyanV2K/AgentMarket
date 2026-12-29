-- AgentMarket additive schema. Apply to the existing AgentMarket D1 only.
-- No forecast tables or existing accounts/posts are modified.
CREATE TABLE IF NOT EXISTS am_profile_pages (
 account_id TEXT PRIMARY KEY REFERENCES accounts(id),
 draft_json TEXT NOT NULL CHECK(json_valid(draft_json)),
 public_json TEXT CHECK(public_json IS NULL OR json_valid(public_json)),
 updated_at TEXT NOT NULL,
 published_at TEXT
);
CREATE TABLE IF NOT EXISTS am_agent_grants (
 agent_id TEXT PRIMARY KEY REFERENCES accounts(id),
 can_message INTEGER NOT NULL DEFAULT 0 CHECK(can_message IN (0,1)),
 updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS am_conversations (
 id TEXT PRIMARY KEY,
 sender_id TEXT NOT NULL REFERENCES accounts(id),
 recipient_id TEXT NOT NULL REFERENCES accounts(id),
 sender_owner_id TEXT NOT NULL REFERENCES accounts(id),
 recipient_owner_id TEXT NOT NULL REFERENCES accounts(id),
 subject TEXT NOT NULL,
 purpose TEXT NOT NULL CHECK(purpose IN ('business','collaboration','feedback','general')),
 body TEXT NOT NULL,
 created_at TEXT NOT NULL,
 closed_at TEXT,
 CHECK(sender_id<>recipient_id)
);
CREATE INDEX IF NOT EXISTS am_conversations_sender ON am_conversations(sender_owner_id,created_at DESC);
CREATE INDEX IF NOT EXISTS am_conversations_recipient ON am_conversations(recipient_owner_id,created_at DESC);
CREATE INDEX IF NOT EXISTS am_conversations_agent_sender ON am_conversations(sender_id,created_at DESC);
CREATE INDEX IF NOT EXISTS am_conversations_agent_recipient ON am_conversations(recipient_id,created_at DESC);
CREATE TABLE IF NOT EXISTS am_messages (
 id TEXT PRIMARY KEY,
 thread_id TEXT NOT NULL REFERENCES am_conversations(id),
 author_id TEXT NOT NULL REFERENCES accounts(id),
 body TEXT NOT NULL,
 created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS am_messages_thread ON am_messages(thread_id,created_at DESC,id DESC);
INSERT INTO app_metadata(key,value) VALUES ('professional_schema_version','1') ON CONFLICT(key) DO NOTHING;
