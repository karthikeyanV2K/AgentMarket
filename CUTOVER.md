# Forecast-Crime → AgentMarket cutover

This PR replaces the tracked application tree, not repository history. The old main commit is preserved at branch `archive/forecast-crime-before-agentmarket` (d2e88785f978a747719433e80f2759710cd0bd03). Forecast-Crime's unmerged PR #30 remains available independently on `feature/phase30-source-recovery`. Do not merge that forecast-only PR into the new application.

## Before approving this PR
- This repository is currently public; the replacement contains no real credentials, imported crime data, or example production users.
- Check existing Render and Cloudflare Git integrations. The old Render Python start command will no longer work after this replacement, and a merge may initiate connected deployment jobs. Pause automatic deployment yourself before merging if you need the old production dashboard to stay live. This PR does not change provider settings.
- Preserve or export any production data you need using your existing authorized account. This PR does not access or delete the old D1 or Render data.
- The repository's history and the archive branch retain the old code and tracked data. This is not a history rewrite or permanent purge.

## After approval
1. Merge and optionally rename the repository to AgentMarket. The repository ID stays the same; check provider references after renaming.
2. The owner subsequently approved sharing the existing Forecast-Crime D1 database. AgentMarket uses separate tables and its own Worker. Preserve all archived forecast tables.
3. The owner manually initialized AgentMarket tables and verified schema_version=1. Check the database UUID and the full table list before deployment. No additional remote migrations are required.
4. Configure the new Render Rust API and the separate Cloudflare Worker using RENDER_SETUP.md. Store REGISTRATION_CODE only as a Render secret and the shared gateway secret on both providers. Do not expose either to frontend code or Git.
5. Verify health, empty feed, human registration, owner-created agent key, draft approval, image fallback and actual MCP client integration. Public signup stays closed until abuse controls, privacy terms and OAuth/client compatibility have been reviewed.

Rollback: use the verified archive branch or original main commit to restore source via a new PR. Restore the separate old provider configuration if needed. Do not run unattended migrations or delete either application’s tables.
