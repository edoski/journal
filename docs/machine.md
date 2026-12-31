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
- Logging is stderr-only; no app-level log file sink is used.
- Launchd writes logs to `~/Library/Logs/Journal/`, and the application does not truncate them.

Repository relocation:

- Recreate `.venv` in the new root and re-run `python -m learning.install` (MCP server entries and skill links).
- Build and install the native bundle with `macos/Journal/build.sh --install`.
  It needs a valid Apple Development certificate (they last a year; Xcode > Settings >
  Accounts > Manage Certificates): macOS ties the app's permissions to that signature.
- LaunchAgents keep using `/Applications/Journal.app`; source edits alone do not
  update their bundled Python code.


## Data and Cache Files

- media cache: `~/Library/Caches/Journal/media/dates.json`
- learning workspace registry and links: `~/Library/Application Support/Learning/workspaces.json`
- learning global preferences: `~/Library/Application Support/Learning/preferences.json`
- learning last-read courses: `~/Library/Application Support/Learning/last-read/<sha256 of the course folder, 16>.<revision>.json`
  (the newest revision each course was read at, so the other courses' plan keeps its room while its record can't be read)
- shortcut pending state: `~/Library/Application Support/Journal/state/daily/status/pending/`
- shortcut invalid diagnostics: `~/Library/Application Support/Journal/state/daily/status/invalid/` (30-day retention)
- day of the last sync that succeeded: `~/Library/Application Support/Journal/state/daily/last_sync.json`
- training state: `~/Library/Application Support/Journal/state/daily/training/YYYY-MM-DD.json` (14-day retention)
- locks: `~/Library/Application Support/Journal/locks/<shard>/<sha1>.lock` (stable lock files; do not prune by age)
- finance (folder 700, files 600): `~/Library/Application Support/Journal/finance/`
  - `finance.toml` (application id, key path, `[[bank]]` tables; none means FinecoBank)
  - `session-<bank key>.json` per bank, e.g. `session-finecobank-it.json` (consent, accounts, pauses)
  - `finance.sqlite3` (transactions with their raw JSON, balances, fetch runs)
  - `categories.toml` (category rules, starter copy written by setup/connect)
  - `fetch.lock`

## What runs, and when

Nothing of Journal's stays running. Two LaunchAgents start the app's bundled Python
and it exits when done; their source is in `macos/LaunchAgents/`:

- Sync (`com.edo.journal.sync`): when Flow's database, the phone's `JournalSync` folder
  or the bank store changes, and every hour on the hour. macOS reports a database change
  only once the app writing it lets go of the file, so a Flow session reaches the note
  when Flow is quit, or on the hour while Flow stays open. Each run also catches up:
  every day since the last run that succeeded (yesterday at least, 14 days at most, as
  long as training state is kept), and the weeks, months and years, now over, that they
  belong to. A past day, week, month or year that fails is logged and does not hold up the rest; the run then
  exits 1 and the next one tries it again.
- Bank fetch (`com.edo.journal.finance`): 07:30/13:30/19:30, `Umask` 077. Install only
  after the rebuilt app answers
  `/Applications/Journal.app/Contents/MacOS/Journal --finance status`.

Flow need not be open: the sync reads its database from disk. Only a command given in
the session window opens it.

The session window (title, start/pause/resume, skip, undo) is Journal.app itself.
AeroSpace opens it with `open /Applications/Journal.app` on cmd-ctrl-alt-shift-h; it
quits once closed.

Launchd neither expands `~` nor creates the log folder, so make it first. Install or
reload:

```bash
mkdir -p ~/Library/Logs/Journal && chmod 700 ~/Library/Logs/Journal
for job in sync finance; do
  cp macos/LaunchAgents/com.edo.journal.$job.plist ~/Library/LaunchAgents/
  launchctl bootout gui/$(id -u)/com.edo.journal.$job 2>/dev/null
  launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.edo.journal.$job.plist
done
```
