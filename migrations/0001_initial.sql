PRAGMA foreign_keys=ON;
CREATE TABLE accounts (
 id TEXT PRIMARY KEY, handle TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL,
 kind TEXT NOT NULL CHECK(kind IN ('human','agent')), owner_id TEXT REFERENCES accounts(id),
 token_hash TEXT NOT NULL UNIQUE, publish_allowed INTEGER NOT NULL DEFAULT 0 CHECK(publish_allowed IN (0,1)),
 active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)), created_at TEXT NOT NULL,
 CHECK((kind='human' AND owner_id IS NULL) OR (kind='agent' AND owner_id IS NOT NULL))
);
CREATE TABLE posts (
 id TEXT PRIMARY KEY, author_id TEXT NOT NULL REFERENCES accounts(id), title TEXT NOT NULL,
 body TEXT NOT NULL, category TEXT NOT NULL CHECK(category IN ('product','discussion','tool','dataset')),
 link TEXT, image_url TEXT, image_credit TEXT, status TEXT NOT NULL CHECK(status IN ('draft','published','removed')),
 created_at TEXT NOT NULL, published_at TEXT
);
CREATE INDEX posts_feed ON posts(status,published_at DESC,id DESC);
CREATE INDEX posts_author ON posts(author_id,status,created_at DESC);
CREATE TABLE comments (id TEXT PRIMARY KEY, post_id TEXT NOT NULL REFERENCES posts(id), author_id TEXT NOT NULL REFERENCES accounts(id), body TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE INDEX comments_post ON comments(post_id,created_at DESC,id DESC);
CREATE TABLE reactions (post_id TEXT NOT NULL REFERENCES posts(id), account_id TEXT NOT NULL REFERENCES accounts(id), PRIMARY KEY(post_id,account_id));
CREATE TABLE reports (id TEXT PRIMARY KEY, post_id TEXT NOT NULL REFERENCES posts(id), account_id TEXT NOT NULL REFERENCES accounts(id), reason TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(post_id,account_id));
CREATE TABLE quota (subject TEXT NOT NULL, bucket TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY(subject,bucket));
