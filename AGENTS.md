# Repository Guidelines

This repository syncs Flow app focus data into an Obsidian journal and builds daily/weekly/monthly/yearly metrics.
It also fetches the owner's own bank transactions (`finance`) for the period notes' FINANCES section,
and holds LearnHarness (`learnharness/`), the study app that runs lessons on the `learning` engine.

## Project Structure

- `sync/`: daily and periodic notes, Flow sessions, media, and grades.
  - `contracts/`: typed data; `ports/`: external integration protocols.
  - `readers/`, `metrics/`, `writers/`: parse, calculate, render.
  - `application/`: daily and period orchestration.
  - `adapters/`: filesystem, status, and media integrations.
  - `study/`: Flow persistence, session enrichment, read-only study context.
  - `daily/`, `periods/`: note composition and period-specific presentation.
  - `notes/`: Markdown operations and note locking.
  - `run/`: CLI parsing, direct dispatch, and integration construction.
- `learning/`: study workspaces, records, retrieval, preferences, planning, notes, and the MCP server.
- `finance/`: Enable Banking client (stdlib, RS256 via system `openssl`), local SQLite store,
  category rules, fetch/connect/status CLI (`python -m finance`) and the read interface for sync.
- `learnharness/`: LearnHarness, the study app (Next.js + Electron, TypeScript), brought in
  with its history by `git subtree` and licensed AGPL-3.0 in its own `LICENSE`. It runs the
  lesson and keeps no learner state; its own `AGENTS.md`, `docs/architecture.md` and
  `docs/merged-study-system.md` govern its code. Its `.github/` is upstream's and does not run.
  What it takes from upstream, and the commit reviewed through, is recorded in `learnharness/UPSTREAM.md`.
- `chiron/`: Chiron, the new study app that will replace LearnHarness (Electron, Vite + React, TypeScript,
  AGPL-3.0). It stands alone: it uses neither the `learning` engine nor any other package here, and
  keeps its own record. Its `README.md` and `AGENTS.md` govern its code.
- `tests/`: behavior, external integrations, and rendering fixtures.
- `tools/check.py`: full, package-focused or app quality checks.
- `macos/Journal/`: native app and bundled sync runtime.

Existing `sync` command lines and rendered notes are compatibility requirements;
the learning agent CLI is an internal interface owned by the skill and adapter,
and internal Python helpers do not need compatibility aliases.

## Read before changing

- a service, a port, metrics, period windows, Flow sessions, `learning/` or how LearnHarness
  uses it: [docs/architecture.md](docs/architecture.md)
- anything a note shows, or a table read from one: [docs/note-format.md](docs/note-format.md)
- `finance/`, its commands or a bank's consent: [docs/finance.md](docs/finance.md)
  (design: [docs/architecture.md](docs/architecture.md#finance))
- grades: [docs/grades.md](docs/grades.md)
- logging: [docs/logging.md](docs/logging.md)
- a path, an env variable, stored data, a LaunchAgent, the macOS app or `session skip`/`remind`:
  [docs/machine.md](docs/machine.md)
- the phone's shortcuts: [docs/shortcut_status_contracts.md](docs/shortcut_status_contracts.md)

## Architecture Rules

### Layering

- `contracts`: typed payloads only, no I/O.
- `ports`: `Protocol` interfaces consumed by application services.
- `adapters`: concrete implementations of ports.
- `application`: orchestration only; depends on `ports` + `contracts`, never on adapter internals.
- composition roots wire implementations:
  - `sync/run/*` (entrypoint in `sync/run/__main__.py`)

### Dependency constraints

- `sync/application` must not import `sync/adapters`.
- `sync/writers` must not import `sync/ports` or `sync/adapters`.
- Non-composition modules outside `sync/run/*` must not import `sync/application` or `sync/adapters`.
- `sync/readers` must stay parse-only (no `sync/application`, `sync/adapters`, `sync/writers`, or `sync/run` imports).
- `sync/periods` must not import `sync/run`.
- No cross-module private (`_name`) imports in `sync/`.
- `sync` must not import `learning`.
- Only `sync/adapters/finance_store.py` imports `finance`, and only `finance.read`;
  `finance` imports neither `sync` nor `learning`.
- Learning reads journal activity and schedules through
  `sync.study.context.journal_summary`; it does not import other sync internals.
- Learning record shapes, validation and the patch rule belong to
  `learning/schema.py`; derived standings and review scheduling to
  `learning/progress.py`; publication and receipts to `learning/records.py`;
  `resume`/`show`/`map`/`standing`/`search` to `learning/retrieval.py` on the single packer in
  `learning/packing.py`; the CLI verb table to `learning/cli.py`; the plan
  kept between reads (the plan as each study day ended) to `learning/told.py`,
  and nothing else keeps a plan.
- `learnharness` reaches the engine only by running `python -m learning` (its
  `CourseRecords` adapter, from the repository root's `.venv/bin/python` unless
  `LH_LEARNING_ENGINE`/`LH_LEARNING_PYTHON` say otherwise) and by composing, per agent, the
  files and `##` sections of `learning/skills/tutor/references/` listed in its
  `ENGINE_DOCTRINE` (`evidence.md`, `teaching.md`, `reviews.md`, and sections of
  `records.md` and `course.md`); renaming such a file or section fails the app's
  tests. The composed parts name no tools, which the app's tests check. The Python
  packages never import or read `learnharness`.

### Rendering architecture

- Charts are rendered only via `sync/writers/charts/api.py::render_chart(spec)`.
  The FINANCES waterfall is `WaterfallSpec` (one geometry rule for every case:
  scale from the lowest to the highest running total with zero included; steps
  chained and at least one cell wide while there is room; totals drawn from zero).
- Markdown tables are rendered only via `sync/writers/tables/api.py::render_table(spec)`.
- Markdown table parsing/row escaping is centralized in `sync/notes/markdown_tables.py`.
- Chart/table specs should expose one canonical field type per value slot; normalize richer domain payloads at call sites instead of widening spec fields with unions.
- Vertical bar charts are geometry-driven: placement of value labels, in-chart labels, and overflow/top rows must be derived from shared bar/anchor geometry rather than metric-specific special cases.
- Every vertical-chart row above the axis is a chart-area row and must start with the chart y-axis glyph at column 0, including any overflow/top annotation rows.
- Additional vertical-chart top rows are data-driven and should be emitted only when the current labels/values require them; avoid fixed extra headroom rows and metric-specific hacks.
- Do not reintroduce legacy one-off chart/table helpers or compatibility shims.

## Run Commands

Requires Python 3.10+ and project venv.

```bash
source .venv/bin/activate
```

### Sync entrypoints

```bash
python -m sync.run period all
python -m sync.run period daily
python -m sync.run period weekly [--date YYYY-MM-DD] [--no-cleanup]
python -m sync.run period monthly [--month YYYY-MM] [--no-cleanup]
python -m sync.run period yearly [--year YYYY]
python -m sync.run grades sync <bsc|msc>
python -m sync.run media book annotations import /abs/path/to/export.html --note /abs/path/to/book.md
```

### Snapshot baseline fixtures

```bash
python tools/regenerate_baselines.py
python tools/regenerate_baselines.py --check
python tools/regenerate_baselines.py --only weekly_metrics.txt --only yearly_metrics.txt
```

### Study CLI

```bash
python3 -m sync.run session rename "Title" [--confirm]
python3 -m sync.run session undo [--confirm]
python3 -m sync.run session skip [--state toggle|status]
python3 -m sync.run session remind [--state toggle|status]
```

## Quality Gate

The configured `tools/hooks/post-commit` hook rebuilds and installs the app after
commits touching `sync/`, `finance/` or `macos/`. Run the quality gate before such commits.

Run the full gate for changes spanning packages, or the focused gate for one:

```bash
source .venv/bin/activate
python tools/check.py
python tools/check.py sync
python tools/check.py learning
python tools/check.py finance
python tools/check.py learnharness
python tools/check.py chiron
```

The gate runs Ruff lint/format checks, strict mypy, import-linter, and Python
behavior tests. Sync checks also verify unchanged rendering fixtures. The full gate
and the `learnharness` scope also run the app's `npm run typecheck`, `npm run lint`
and `npm test` in `learnharness/`, after `npm ci` there (Ruff skips the folder); the
`learning` scope runs the app's tests that use the engine's CLI and tutor references.
The full gate and the `chiron` scope run `npm run check` and `npm test` in `chiron/`; `python` is the full
gate without the apps. CI (`.github/workflows/ci.yml`) runs all of it on macOS and LearnHarness's standalone
build and boot smoke on macOS (Apple Silicon), the only platform the app ships for.

Add `--coverage` when coverage diagnostics are useful. For failure detail, run
`python -m pytest tests/ -v --tb=short`. These deterministic checks establish code
behavior, not teaching efficacy; native-host acceptance is documented in
`docs/learning/behavioral-acceptance.md`.

## Testing Guidance

Validate:

- idempotency: repeated sync runs produce stable output.
- period rendering snapshots: strict line-for-line invariance against deterministic fixture generators; regenerate via `python tools/regenerate_baselines.py` when changes are intentional.
- parsing edge cases: open sessions, malformed shortcut payloads, missing files.
- period historical flags (`--date`, `--month`, `--year`).
- architecture-layer test taxonomy under `tests/sync/`:
  - `adapters/`, `application/`, `readers/`, `writers/`,
    `domain/`, `integration/`, `snapshots/`

## Coding Conventions

- 4-space indentation, snake_case functions, UPPER_SNAKE constants.
- Private helpers prefixed with `_`.
- Prefer small pure helpers over large monolith functions.
- Keep stdlib-only unless explicitly changed by repository policy.
- Preserve deterministic rendering and idempotent sync behavior.

## Security and Safety

- Never commit personal journal content.
- The owner's course folders and the study apps' own data (`Chiron` and `Learning` in
  `~/Library/Application Support/`) are live: only read them, and never use them as test data.
  A change the owner approves is backed up first, then applied and checked, with no preview round.
- Treat Flow DB as read-mostly; write operations must be intentional and minimal.
- Finance makes network calls only in `connect` and `fetch`, and drives Chrome only to
  open the bank link and read or close tab addresses; tests use fakes. Never read,
  copy or print the Enable Banking private key; never disable TLS verification.
- Use file locks for note writes.
- Avoid destructive git commands (`reset --hard`, checkout of unknown changes).
