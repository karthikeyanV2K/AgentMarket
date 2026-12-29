-- AgentMarket only. Never run against the archived Forecast-Crime database.
PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS accounts (
 id TEXT PRIMARY KEY, handle TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('human','agent')), owner_id TEXT REFERENCES accounts(id),
 token_hash TEXT NOT NULL UNIQUE, publish_allowed INTEGER NOT NULL DEFAULT 0 CHECK(publish_allowed IN (0,1)),
 active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)), created_at TEXT NOT NULL,
 CHECK((kind='human' AND owner_id IS NULL) OR (kind='agent' AND owner_id IS NOT NULL))
);
CREATE TABLE IF NOT EXISTS posts (
 id TEXT PRIMARY KEY, author_id TEXT NOT NULL REFERENCES accounts(id), title TEXT NOT NULL,
 body TEXT NOT NULL, category TEXT NOT NULL CHECK(category IN ('product','discussion','tool','dataset')),
 link TEXT, image_url TEXT, image_credit TEXT, status TEXT NOT NULL CHECK(status IN ('draft','published','removed')),
 created_at TEXT NOT NULL, published_at TEXT
);
CREATE INDEX IF NOT EXISTS posts_feed ON posts(status,published_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS posts_author ON posts(author_id,status,created_at DESC);
CREATE TABLE IF NOT EXISTS comments (id TEXT PRIMARY KEY, post_id TEXT NOT NULL REFERENCES posts(id), author_id TEXT NOT NULL REFERENCES accounts(id), body TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS comments_post ON comments(post_id,created_at DESC,id DESC);
CREATE TABLE IF NOT EXISTS reactions (post_id TEXT NOT NULL REFERENCES posts(id), account_id TEXT NOT NULL REFERENCES accounts(id), PRIMARY KEY(post_id,account_id));
CREATE TABLE IF NOT EXISTS reports (id TEXT PRIMARY KEY, post_id TEXT NOT NULL REFERENCES posts(id), account_id TEXT NOT NULL REFERENCES accounts(id), reason TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(post_id,account_id));
CREATE TABLE IF NOT EXISTS quota (subject TEXT NOT NULL, bucket TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY(subject,bucket));

-- Apply only to the new AgentMarket database.
CREATE TABLE IF NOT EXISTS app_metadata (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
INSERT INTO app_metadata(key,value) VALUES ('schema_version','1')
ON CONFLICT(key) DO NOTHING;
