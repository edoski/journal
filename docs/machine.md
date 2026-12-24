# On the Mac

Paths, stored data and the jobs that run Journal.

## Configuration and Paths

Central path/env resolution lives in `sync/config.py` (`PATHS`).

Primary env overrides:

- `JOURNAL_DIR`, `VAULT_DIR`, `BOOKS_DIR`, `PODCASTS_DIR`
- `DAILY_TEMPLATE_PATH`, `WEEKLY_TEMPLATE_PATH`, `MONTHLY_TEMPLATE_PATH`, `YEARLY_TEMPLATE_PATH`
- `SCHEDULE_PATH`, `BSC_GRADES_PATH`, `MSC_GRADES_PATH`
- `JOURNAL_SUPPORT_DIR`, `JOURNAL_STATE_DIR`, `DAILY_STATE_DIR`, `TRAINING_STATE_DIR`
- `MEDIA_CACHE_DIR`, `LOCK_DIR`
- `FINANCE_DIR` (default `<JOURNAL_SUPPORT_DIR>/finance`; `finance/config.py` resolves
  the same rule, since finance does not import sync)
- `FLOW_DB_PATH`, `ICLOUD_SHORTCUTS_DIR`, `ICLOUD_JOURNALSYNC_DIR`

## Runtime Configuration

Path resolution precedence:

1. Process env vars from the invoking shell (interactive terminal runs).
2. Defaults in `sync/config.py` (home/vault-derived fallbacks).

Operational guidance:

- Keep LaunchAgents minimal. They invoke `Journal.app --run`, which runs the
  bundled `python -m sync.run`.
- Use shell profile exports only for terminal convenience; do not rely on them for launchd jobs.
- Keep env var names explicit; use clean breaks when storage semantics change.
- `sync.run session skip` is session-first: it no-ops unless Flow is currently in `Flow` phase and the latest Flow DB row is an open flow session.
- `sync.run session remind` is session-first: it no-ops unless Flow is currently in `Flow` phase and the latest Flow DB row is an open flow session.
- Logging is stderr-only; no app-level log file sink is used.
- Launchd writes logs to `/tmp` and the application does not truncate them.

Repository relocation:

- Recreate `.venv` in the new root and re-run `python -m learning.install` (MCP server entries and skill links).
- Build and install the native bundle with `macos/Journal/build.sh --install`.
- LaunchAgents keep using `/Applications/Journal.app`; source edits alone do not
  update their bundled Python code.

The configured `tools/hooks/post-commit` hook rebuilds and installs the app after
commits touching `sync/`, `finance/` or `macos/`. Run the quality gate before such commits.

## Data and Cache Files

- media cache: `~/Library/Caches/Journal/media/dates.json`
- learning workspace registry and links: `~/Library/Application Support/Learning/workspaces.json`
- learning global preferences: `~/Library/Application Support/Learning/preferences.json`
- learning last-read courses: `~/Library/Application Support/Learning/last-read/<sha256 of the course folder, 16>.<revision>.json`
  (the newest revision each course was read at, so the other courses' plan keeps its room while its record can't be read)
- flow reminder state: `~/Library/Application Support/Journal/state/flow_reminder_state.json`
- shortcut pending state: `~/Library/Application Support/Journal/state/daily/status/pending/`
- shortcut invalid diagnostics: `~/Library/Application Support/Journal/state/daily/status/invalid/` (30-day retention)
- training state: `~/Library/Application Support/Journal/state/daily/training/YYYY-MM-DD.json` (14-day retention)
- locks: `~/Library/Application Support/Journal/locks/<shard>/<sha1>.lock` (stable lock files; do not prune by age)
- finance (folder 700, files 600): `~/Library/Application Support/Journal/finance/`
  - `finance.toml` (application id, key path, `[[bank]]` tables; none means FinecoBank)
  - `session-<bank key>.json` per bank, e.g. `session-finecobank-it.json` (consent, accounts, pauses)
  - `finance.sqlite3` (transactions with their raw JSON, balances, fetch runs)
  - `categories.toml` (category rules, starter copy written by setup/connect)
  - `fetch.lock`

## LaunchAgents

- Journal sync: `~/Library/LaunchAgents/com.edo.journal.sync.plist`
- Skip automation: `~/Library/LaunchAgents/com.edo.journal.skip.plist`
- Remind automation: `~/Library/LaunchAgents/com.edo.journal.remind.plist`
- Bank fetch: `~/Library/LaunchAgents/com.edo.journal.finance.plist` (source in
  `macos/LaunchAgents/`, 07:30/13:30/19:30, `Umask` 077, logs in
  `/Users/edo/Library/Logs/Journal/finance.{out,err}`: launchd neither expands `~`
  nor creates the folder, so `mkdir -m 700 -p ~/Library/Logs/Journal` comes first;
  the period sync picks the data up on its own schedule). Install only after the
  rebuilt app answers `/Applications/Journal.app/Contents/MacOS/Journal --finance status`.

Reload:

```bash
launchctl unload ~/Library/LaunchAgents/com.edo.journal.sync.plist
launchctl load ~/Library/LaunchAgents/com.edo.journal.sync.plist

launchctl unload ~/Library/LaunchAgents/com.edo.journal.skip.plist
launchctl load ~/Library/LaunchAgents/com.edo.journal.skip.plist

launchctl unload ~/Library/LaunchAgents/com.edo.journal.remind.plist
launchctl load ~/Library/LaunchAgents/com.edo.journal.remind.plist
```
