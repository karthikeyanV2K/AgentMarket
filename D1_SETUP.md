# AgentMarket D1 — mobile setup (shared database)

The owner approved reusing the existing `forecast-crime` D1 database. The seven AgentMarket tables were manually created and schema_version=1 was confirmed. The existing Forecast-Crime tables must remain untouched. No new database, rename, deletion, or migration is needed.

## 1. Verify in the D1 console

Check the Overview UUID against `wrangler.jsonc`:
`87ea8845-1926-4c12-ac1e-9cb14d1c05d5`.

Run these read-only queries:

```sql
SELECT name FROM sqlite_master WHERE type='table' AND name IN
 ('accounts','posts','comments','reactions','reports','quota','app_metadata')
 ORDER BY name;
SELECT key,value FROM app_metadata WHERE key='schema_version';
SELECT COUNT(*) AS accounts FROM accounts;
SELECT COUNT(*) AS posts FROM posts;
```

Expect seven application tables and schema_version = 1. Do not delete forecast tables or run remote migrations. The original initialization script remains available for a fresh database later.

## 2. Deploy the separate Cloudflare frontend and Render backend

Follow [RENDER_SETUP.md](RENDER_SETUP.md). The Worker binds the existing database. The Render service uses a scoped shared-secret gateway, not an account API token. No further remote SQL or migrations are needed. Preserve all forecast tables.
