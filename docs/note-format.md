# Note format

The formats of the tables and sections that Journal reads or generates. Leave all other text in
a note as it is. `GRADES.md` is in [grades.md](grades.md).

- Daily `STUDY` tables are canonical only when they include:
  - `| TIME | ACTIVITY | DURATION | INTERRUPT | BREAK |`
- Daily `TRAINING` rows with a positive `DURATION` are canonical only when `TIME` is `HH:MM - HH:MM` (24-hour); non-canonical values are rejected with explicit errors.
- Periodic `TRAINING` type summary tables are canonical only when they include:
  - `| TIME | ACTIVITY | DURATION | INTERRUPT |`
  - one row per activity type, with one dominant averaged `HH:MM - HH:MM` range
- Periodic `MEDIA` tables are canonical only when they include:
  - `| TYPE | AUTHOR | TITLE | DATE |`
  - `AUTHOR` is a book note's `author`, a podcast note's `host`, or, for a series,
    its index note's `host` falling back to the latest in-range episode's; media
    without one renders a blank cell
  - rows are sorted globally by `DATE`, intermixing books and podcasts
- `notes/podcasts/` entries render in periodic `MEDIA` tables only when:
  - a note directly in the directory sets `visible: true`; it renders as its own entry
  - a subdirectory is a series: it renders as one entry titled after the folder, dated
    by its latest episode inside the period window
  - a series is represented by its `<folder>/<folder>.md` index note, whose
    `visible: true` opts the whole series in exactly as a standalone podcast note does
    for itself; episodes' own `visible` properties are ignored inside a series
  - the index note's episode table is regenerated on every scan from all its episodes
    in watch order, so only its frontmatter may be hand-edited; a series without an
    index note gets a hidden one (`visible: false`) written on the next scan
- Periodic `FINANCES` sections (only when bank data exists and the period has entries):
  - placed after `SLEEP` and before `MEDIA`
  - monthly and yearly: the waterfall (INCOME, spending categories by net amount
    descending, INVESTED, LEFT), then `| CATEGORY | AMOUNT | SHARE |` (spending
    categories with a positive net only), then transaction link lines
  - weekly: no waterfall; the category table and one link per month the week touches
  - monthly link: `**[[YYYY-MM transactions|N transactions →]]**`; weekly and yearly
    links prefix the month: `**[[YYYY-MM transactions|SEP: N transactions →]]**`,
    `N` being the linked month's entry count
  - money rules: categories are nets (a refund a rule matched reduces its category);
    money in that no rule matched (shown as Other) counts as INCOME, as do the
    Income and Interest categories; Transfer and Gifts entries count nowhere;
    SPENT never goes below €0
  - waterfall below €1 of spread: no chart; tiny steps more than 2 cells from
    their exact place become a `▏` marker; LEFT is always drawn at its exact value
  - unreadable bank data: `### **FINANCES**` then `` `finance data unreadable: <reason>` ``
- Periodic `SUMMARY` gains a `SPENT` row when bank data exists: whole euros, CURRENT
  and PREVIOUS period totals, moving-average column `€N/wk`, `€N/mo` or `€N/yr`;
  `—` for periods the bank data does not cover from their first day (they stay
  out of the average); an opening day set with `finance opened` completes only
  the period that contains it (periods ending earlier stay `—`); `finance status`
  shows it, or says when the stored date is broken
- Transactions notes `transactions/YYYY-MM transactions.md` are generated whole:
  - first line `Month: [[YYYY-MM]]`, a blank line, then
    `| TYPE | CATEGORY | DESCRIPTION | AMOUNT | DATE |`
  - every entry booked that month, Transfer included, sorted by date (IN before OUT
    on a day); bank text is escaped as plain text; nothing is written while the
    bank data is unreadable
  - written when the month's note syncs and whenever a weekly or yearly note links to
    the month; hand edits are overwritten
- `PROTOCOL.md` `## SCHEDULE` is canonical only when it includes:
  - `| RULE | STUDY_START | STUDY_END | LUNCH_START | LUNCH_END | WORKOUT_START |`
  - required `DEFAULT` row with full values
  - optional `WEEKDAY:...` and `DATE:YYYY-MM-DD` override rows
  - `OFF` is allowed only as `STUDY_START=OFF` and `STUDY_END=OFF` on non-`DEFAULT` rows
  - `OFF` rows must leave `LUNCH_START`, `LUNCH_END`, and `WORKOUT_START` blank
