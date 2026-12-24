# Finance

How the bank data is fetched and renewed. The design is in [architecture.md](architecture.md#finance).

```bash
python -m finance setup --application-id ID --key ~/.config/enablebanking/ID.pem
python -m finance connect [--bank NAME]  # bank login in Chrome, read back from its tabs
python -m finance fetch            # balances + transactions (launchd: 3x a day); renews due consents
python -m finance status
python -m finance rules check
python -m finance rules unmatched --month YYYY-MM
python -m finance opened YYYY-MM-DD [--account 0653]  # a new account's opening day (never automatic)
python -m finance credits --since YYYY-MM-DD --json   # read-only, for biz
python -m finance debits --since YYYY-MM-DD --json    # read-only, for biz; with the Round up runs
python -m finance balance --json                      # read-only, for biz
python -m finance balance --history --since YYYY-MM-DD --json  # one a day per account, for biz
```

From the installed app: `/Applications/Journal.app/Contents/MacOS/Journal --finance <command>`
(only after a rebuild that includes `finance/`: an older app treats `--finance` as a
normal launch). Category rules apply when notes sync, so a rules edit reaches a past
note only when it is synced again (e.g. `python -m sync.run period monthly --month YYYY-MM`).
`fetch` exits 0 on success or a clean skip (another fetch running, the 6-hour pause
after a 429), 3 when the bank consent must be renewed, 1 on other errors.

Trade Republic's Round up (`finance/roundup.py`, a `roundup` rule in `categories.toml`
with the multiplier, run days, start day and, once switched off or changed, last run):
each run's debit is taken only when the card payments' round-ups add up to it to the
cent, trying both sides of the run's cut-off for payments booked near it (a payment
is booked up to 3 days late). A run that matches no debit, or more than one, is
reported in `debits --json` `roundups` and its candidate debits stay Other; nothing
is guessed. When one debit matches but the payments near its cut-off can be split
more than one way, the run is matched and the next run treats those payments as
optional.

Consent renewal (Trade Republic every 90 days, FinecoBank every 180): after fetching
every bank, `fetch` renews each consent that ends today or has ended (never earlier),
still holding the fetch lock. It opens the bank login in Google Chrome, posts a
notification, reads Chrome's tab addresses until one is the redirect URL with this
attempt's `state` (at most 15 minutes), stores the new session, closes the tab and
the previous session, and fetches that bank again. A failure or timeout is notified
and left to the next scheduled run. `connect` does the same by hand; without
`--bank` it picks the bank not connected, then ended, then ending soonest, and asks
for the pasted address only when Chrome cannot be opened or read (one line says why).
`Journal --finance` runs its command as a process responsible for itself, so macOS
attributes the Automation request to Journal, from a terminal as from launchd: the
first `connect` asks once "Journal wants access to control Google Chrome"
(System Settings > Privacy & Security > Automation > Journal). Notifications come
from `osascript` (listed under Script Editor in System Settings > Notifications).
