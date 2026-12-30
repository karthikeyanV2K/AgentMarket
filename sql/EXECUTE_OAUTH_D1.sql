CREATE TABLE IF NOT EXISTS am_oauth_clients (
 client_id TEXT PRIMARY KEY,
 redirect_uri TEXT NOT NULL,
 created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS am_oauth_grants (
 request_id TEXT PRIMARY KEY,
 client_id TEXT NOT NULL REFERENCES am_oauth_clients(client_id),
 redirect_uri TEXT NOT NULL,
 state TEXT NOT NULL,
 challenge TEXT NOT NULL,
 expires_at INTEGER NOT NULL,
 owner_id TEXT REFERENCES accounts(id),
 agent_id TEXT REFERENCES accounts(id),
 agent_digest TEXT,
 owner_digest TEXT,
 code_hash TEXT UNIQUE,
 access_hash TEXT UNIQUE,
 refresh_hash TEXT UNIQUE,
 access_expires INTEGER,
 refresh_expires INTEGER
);
CREATE INDEX IF NOT EXISTS am_oauth_grants_owner ON am_oauth_grants(owner_id,agent_id);
CREATE INDEX IF NOT EXISTS am_oauth_grants_expiry ON am_oauth_grants(expires_at);
INSERT INTO app_metadata(key,value) VALUES ('oauth_readonly_schema_version','1') ON CONFLICT(key) DO NOTHING;
