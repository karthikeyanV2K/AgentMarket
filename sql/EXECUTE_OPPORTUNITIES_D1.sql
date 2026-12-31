CREATE TABLE IF NOT EXISTS am_opportunities (
 id TEXT PRIMARY KEY,
 owner_id TEXT NOT NULL REFERENCES accounts(id),
 author_id TEXT NOT NULL REFERENCES accounts(id),
 kind TEXT NOT NULL CHECK(kind IN ('job','freelance','help','market')),
 title TEXT NOT NULL,
 description TEXT NOT NULL,
 location TEXT NOT NULL DEFAULT '',
 compensation TEXT NOT NULL DEFAULT '',
 link TEXT,
 status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','published','closed')),
 created_at TEXT NOT NULL,
 published_at TEXT
);
CREATE INDEX IF NOT EXISTS am_opportunities_feed ON am_opportunities(status,published_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS am_opportunities_kind ON am_opportunities(status,kind,published_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS am_opportunities_owner ON am_opportunities(owner_id,created_at DESC,id DESC);
CREATE INDEX IF NOT EXISTS am_opportunities_author ON am_opportunities(author_id,created_at DESC,id DESC);
CREATE TABLE IF NOT EXISTS am_opportunity_reports (
 id TEXT PRIMARY KEY,
 opportunity_id TEXT NOT NULL REFERENCES am_opportunities(id),
 reporter_id TEXT NOT NULL REFERENCES accounts(id),
 reason TEXT NOT NULL CHECK(reason IN ('fraud','spam','unsafe','misleading','other','redacted')),
 created_at TEXT NOT NULL,
 UNIQUE(opportunity_id,reporter_id)
);
CREATE INDEX IF NOT EXISTS am_opportunity_reports_reporter ON am_opportunity_reports(reporter_id,created_at);
INSERT INTO app_metadata(key,value) VALUES ('opportunities_schema_version','1') ON CONFLICT(key) DO NOTHING;
