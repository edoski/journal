from __future__ import annotations

import argparse
from dataclasses import replace
from datetime import date, time, timedelta
from pathlib import Path
import pytest

import sync.run.__main__ as cli
from sync.config import PATHS
from sync.adapters.markdown_notes import MarkdownNoteStore
from sync.contracts.schedule import DayScheduleProfile
from sync.run import wiring
from sync.run.commands import grades as grades_cmd
from sync.run.commands import media_books as media_books_cmd
from sync.run.commands import media_common as media_common_cmd
from sync.run.commands import media_podcast as media_podcast_cmd


def _media_add_args(
    *,
    url: str = "https://www.youtube.com/watch?v=abc123",
    date: str | None = None,
    title: str | None = None,
    host: str | None = None,
) -> argparse.Namespace:
    return argparse.Namespace(url=url, date=date, title=title, host=host)


def _media_book_annotations_import_args(
    *,
    html_path: str,
    note: str,
    work: str | None = None,
) -> argparse.Namespace:
    return argparse.Namespace(html_path=html_path, note=note, work=work)


def _grades_sync_args(degree: str = "bsc") -> argparse.Namespace:
    return argparse.Namespace(degree=degree)


def _default_schedule() -> DayScheduleProfile:
    return DayScheduleProfile(
        study_start=time(8, 0),
        study_end=time(18, 0),
        lunch_start=time(13, 30),
        lunch_end=time(14, 30),
        workout_start=time(18, 0),
        is_off_day=False,
    )


def _patch_daily_dependencies(
    monkeypatch: pytest.MonkeyPatch,
    *,
    session_source_factory,
    status_source_factory,
    schedule_source_factory,
) -> None:
    monkeypatch.setattr(wiring, "bootstrap_storage_layout", lambda: None)
    monkeypatch.setattr(wiring, "FlowStudySessionSource", session_source_factory)
    monkeypatch.setattr(wiring, "ICloudDailyStatusSource", status_source_factory)
    monkeypatch.setattr(wiring, "MarkdownScheduleSource", schedule_source_factory)
    monkeypatch.setattr(wiring, "MarkdownNoteStore", object)
    monkeypatch.setattr(wiring, "JsonDailyTrainingStateStore", object)


class _StubMediaCacheStore:
    def __init__(self) -> None:
        self.saved: list[dict[str, dict[str, str]]] = []

    def load(self) -> dict[str, dict[str, str]]:
        return {"books": {"Book A": "2026-01-01"}, "podcasts": {}}

    def save(self, state: dict[str, dict[str, str]]) -> None:
        self.saved.append(state)


def _write_book_template(path: Path) -> None:
    path.write_text(
        "\n".join(
            [
                "---",
                "author:",
                'completed: <% tp.date.now("YYYY-MM-DD") %>',
                "---",
                "",
                "## Highlights",
                "---",
                "",
                "## Reflections",
                "---",
                "",
            ]
        ),
        encoding="utf-8",
    )


def _write_podcast_template(path: Path) -> None:
    path.write_text(
        "\n".join(
            [
                "---",
                "host:",
                'date: <% tp.date.now("YYYY-MM-DD") %>',
                "link:",
                "visible: false",
                "genre: psychology",
                "---",
                "",
                "# Notes",
            ]
        )
        + "\n",
        encoding="utf-8",
    )


def _media_deps(
    tmp_path: Path,
    *,
    today: date | None = None,
    cache_store: _StubMediaCacheStore | None = None,
) -> tuple[media_common_cmd.MediaCommandDeps, Path]:
    vault_dir = tmp_path / "vault"
    templates_dir = vault_dir / "notes" / "templates"
    podcasts_dir = vault_dir / "notes" / "podcasts"
    templates_dir.mkdir(parents=True, exist_ok=True)
    podcasts_dir.mkdir(parents=True, exist_ok=True)
    _write_book_template(templates_dir / "book.md")
    _write_podcast_template(templates_dir / "podcast.md")
    deps = media_common_cmd.MediaCommandDeps(
        paths=replace(
            PATHS,
            vault_dir=str(vault_dir),
            podcasts_dir=str(podcasts_dir),
        ),
        media_cache_store_factory=lambda: cache_store or _StubMediaCacheStore(),
        note_store=MarkdownNoteStore(lock_root=str(tmp_path / "note-locks")),
        today=lambda: today or date.today(),
    )
    return deps, podcasts_dir


def _write_book_note(path: Path) -> None:
    path.write_text(
        "\n".join(
            [
                "---",
                "author: Carl Jung",
                "completed:",
                "---",
                "",
                "## Highlights",
                "---",
                "",
                "| PAGE | QUOTE |",
                "| ---- | ----- |",
                "| **1** | Old quote |",
                "",
                "## Reflections",
                "---",
                "",
                "- Keep this reflection",
                "",
            ]
        )
        + "\n",
        encoding="utf-8",
    )


def _write_kindle_export(path: Path) -> None:
    path.write_text(
        "".join(
            [
                "<html><body>",
                '<div class="bookTitle">Memories Dreams Reflections</div>',
                '<div class="authors">Carl Jung</div>',
                '<div class="noteHeading">Highlight - Page 293 · Location 3835</div>',
                '<div class="noteText">First quote with a | pipe</div>',
                '<div class="noteHeading">Bookmark - Page 294 · Location 3840</div>',
                '<div class="noteHeading">Highlight - Location 3901</div>',
                '<div class="noteText">Second quote</div>',
                "</body></html>",
            ]
        ),
        encoding="utf-8",
    )


def _write_anthology_kindle_export(path: Path) -> None:
    path.write_text(
        "".join(
            [
                "<html><body>",
                '<div class="bookTitle">Complete Works of Fyodor Dostoyevsky</div>',
                '<div class="authors">Fyodor Dostoyevsky</div>',
                (
                    '<div class="noteHeading">'
                    'Highlight(<span class="highlight_yellow">yellow</span>) - '
                    "THE IDIOT > Location 38592"
                    "</div>"
                ),
                '<div class="noteText">The Idiot quote</div>',
                (
                    '<div class="noteHeading">'
                    'Highlight(<span class="highlight_yellow">yellow</span>) - '
                    "THE BROTHERS KARAMAZOV > Location 73625"
                    "</div>"
                ),
                '<div class="noteText">Karamazov quote one</div>',
                (
                    '<div class="noteHeading">'
                    'Highlight(<span class="highlight_yellow">yellow</span>) - '
                    "THE BROTHERS KARAMAZOV > Page 512 · Location 74206"
                    "</div>"
                ),
                '<div class="noteText">Karamazov quote two</div>',
                "</body></html>",
            ]
        ),
        encoding="utf-8",
    )


def _write_grades_note(path: Path) -> None:
    path.write_text(
        "\n".join(
            [
                "## YEAR 1",
                "| EXAM | CFU | GRADE |",
                "| ---- | --- | ----- |",
                "| ALGORITHMS | 6 | 30L |",
                "| ENGLISH B1 | 3 | ID |",
                "",
                "## YEAR 2",
                "| EXAM | CFU | GRADE |",
                "| ---- | --- | ----- |",
                "| MICROECONOMIA | 6 | 24 |",
                "",
                "## OVERALL",
                "| AVERAGE GRADE | % | CFU | LODE | BONUS | THESIS | FINAL |",
                "| ------------- | - | --- | ---- | ----- | ------ | ----- |",
                "| 0 | 0 | 0 | 0 | 0 | 6 | 0 |",
                "",
            ]
        )
        + "\n",
        encoding="utf-8",
    )


def test_run_daily_sync_non_today_days_first_then_today(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    anchor_day = date.today()
    loaded_session_days: list[date] = []
    resolved_schedule_days: list[date] = []
    synced_days: list[tuple[date, list[dict[str, str]]]] = []

    class _FakeSessionSource:
        def load_sessions(
            self,
            day: date,
            day_schedule: DayScheduleProfile,
        ) -> list[dict[str, str]]:
            loaded_session_days.append(day)
            assert day_schedule == _default_schedule()
            return [{"source_day": day.isoformat()}]

    class _FakeStatusSource:
        def target_days(self, run_anchor: date) -> tuple[date, ...]:
            assert run_anchor == anchor_day
            return (
                run_anchor,
                run_anchor - timedelta(days=1),
                run_anchor - timedelta(days=2),
            )

    class _FakeDailySyncService:
        def __init__(self, **kwargs) -> None:
            _ = kwargs

        def sync_day(
            self,
            day: date,
            sessions: list[dict[str, str]],
        ) -> bool:
            synced_days.append((day, sessions))
            return True

    class _FakeScheduleSource:
        def resolve_day(self, day: date) -> DayScheduleProfile:
            resolved_schedule_days.append(day)
            return _default_schedule()

    monkeypatch.setattr(wiring, "DailySyncService", _FakeDailySyncService)

    _patch_daily_dependencies(
        monkeypatch,
        session_source_factory=_FakeSessionSource,
        status_source_factory=lambda: _FakeStatusSource(),
        schedule_source_factory=_FakeScheduleSource,
    )
    wiring.run_daily_sync()

    expected_days = [
        anchor_day - timedelta(days=2),
        anchor_day - timedelta(days=1),
        anchor_day,
    ]
    assert loaded_session_days == expected_days
    assert resolved_schedule_days == expected_days
    assert [day for day, _sessions in synced_days] == expected_days


@pytest.mark.parametrize("late_evening", [False, True])
def test_run_daily_sync_takes_in_yesterday_when_it_has_sessions(
    monkeypatch: pytest.MonkeyPatch,
    late_evening: bool,
) -> None:
    anchor_day = date.today()
    yesterday = anchor_day - timedelta(days=1)
    loaded_session_days: list[date] = []
    resolved_schedule_days: list[date] = []
    synced_days: list[date] = []

    class _FakeSessionSource:
        def load_sessions(
            self,
            day: date,
            day_schedule: DayScheduleProfile,
        ) -> list[dict[str, str]]:
            loaded_session_days.append(day)
            assert day_schedule == _default_schedule()
            if late_evening and day == yesterday:
                return [{"source_day": day.isoformat()}]
            return []

    class _FakeStatusSource:
        def target_days(self, run_anchor: date) -> tuple[date, ...]:
            assert run_anchor == anchor_day
            return (run_anchor,)

    class _FakeDailySyncService:
        def __init__(self, **kwargs) -> None:
            _ = kwargs

        def sync_day(
            self,
            day: date,
            sessions: list[dict[str, str]],
        ) -> bool:
            _ = sessions
            synced_days.append(day)
            return True

    class _FakeScheduleSource:
        def resolve_day(self, day: date) -> DayScheduleProfile:
            resolved_schedule_days.append(day)
            return _default_schedule()

    monkeypatch.setattr(wiring, "DailySyncService", _FakeDailySyncService)

    _patch_daily_dependencies(
        monkeypatch,
        session_source_factory=_FakeSessionSource,
        status_source_factory=lambda: _FakeStatusSource(),
        schedule_source_factory=_FakeScheduleSource,
    )
    wiring.run_daily_sync()

    assert loaded_session_days == [yesterday, anchor_day]
    assert resolved_schedule_days == [yesterday, anchor_day]
    assert synced_days == ([yesterday] if late_evening else []) + [anchor_day]


def test_monthly_sync_default_anchors_window_to_today(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    class _FrozenDate(date):
        @classmethod
        def today(cls) -> date:
            return cls(2026, 6, 19)

    captured: list[tuple[date, date | None]] = []

    class _FakePeriodSyncService:
        def sync_month(
            self,
            window,
            note_path,
            *,
            cleanup_previous,
            cleanup_previous_runner,
        ) -> None:
            _ = note_path, cleanup_previous, cleanup_previous_runner
            captured.append((window.target_date, window.current_date))

    monkeypatch.setattr(wiring.datetime, "date", _FrozenDate)
    monkeypatch.setattr(
        wiring,
        "_build_period_sync_service",
        lambda: _FakePeriodSyncService(),
    )
    monkeypatch.setattr(wiring, "journal_path", lambda filename: filename)

    monkeypatch.setattr(wiring, "bootstrap_storage_layout", lambda: None)
    wiring.run_monthly_sync(month_arg=None, no_cleanup=True)

    assert captured == [(date(2026, 6, 19), date(2026, 6, 19))]


def test_monthly_sync_historical_month_has_no_current_marker(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    class _FrozenDate(date):
        @classmethod
        def today(cls) -> date:
            return cls(2026, 7, 8)

    captured: list[tuple[date, date | None]] = []

    class _FakePeriodSyncService:
        def sync_month(
            self,
            window,
            note_path,
            *,
            cleanup_previous,
            cleanup_previous_runner,
        ) -> None:
            _ = note_path, cleanup_previous, cleanup_previous_runner
            captured.append((window.target_date, window.current_date))

    monkeypatch.setattr(wiring.datetime, "date", _FrozenDate)
    monkeypatch.setattr(
        wiring,
        "_build_period_sync_service",
        lambda: _FakePeriodSyncService(),
    )
    monkeypatch.setattr(wiring, "journal_path", lambda filename: filename)

    monkeypatch.setattr(wiring, "bootstrap_storage_layout", lambda: None)
    wiring.run_monthly_sync(month_arg="2026-06", no_cleanup=True)

    assert captured == [(date(2026, 6, 30), None)]


def test_weekly_sync_historical_week_uses_week_end_without_current_marker(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    class _FrozenDate(date):
        @classmethod
        def today(cls) -> date:
            return cls(2026, 7, 8)

    captured: list[tuple[date, date | None]] = []

    class _FakePeriodSyncService:
        def sync_week(
            self,
            window,
            note_path,
            *,
            cleanup_previous,
            cleanup_previous_runner,
        ) -> None:
            _ = note_path, cleanup_previous, cleanup_previous_runner
            captured.append((window.target_date, window.current_date))

    monkeypatch.setattr(wiring.datetime, "date", _FrozenDate)
    monkeypatch.setattr(
        wiring,
        "_build_period_sync_service",
        lambda: _FakePeriodSyncService(),
    )
    monkeypatch.setattr(wiring, "journal_path", lambda filename: filename)

    monkeypatch.setattr(wiring, "bootstrap_storage_layout", lambda: None)
    wiring.run_weekly_sync(date_arg="2026-06-29", no_cleanup=True)

    assert captured == [(date(2026, 7, 5), None)]


def test_period_all_runs_in_expected_order(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[str] = []
    monkeypatch.setattr(
        wiring,
        "run_daily_sync",
        lambda: calls.append("daily"),
    )
    monkeypatch.setattr(
        wiring,
        "run_weekly_sync",
        lambda *, date_arg, no_cleanup: calls.append(f"weekly:{date_arg}:{no_cleanup}"),
    )
    monkeypatch.setattr(
        wiring,
        "run_monthly_sync",
        lambda *, month_arg, no_cleanup: calls.append(
            f"monthly:{month_arg}:{no_cleanup}"
        ),
    )
    monkeypatch.setattr(
        wiring,
        "run_yearly_sync",
        lambda *, year_arg: calls.append(f"yearly:{year_arg}"),
    )

    rc = cli.main(["period", "all"])

    assert rc == 0
    assert calls == [
        "daily",
        "weekly:None:False",
        "monthly:None:False",
        "yearly:None",
    ]


def test_period_all_is_fail_fast(monkeypatch: pytest.MonkeyPatch) -> None:
    calls: list[str] = []

    def _boom_daily() -> None:
        calls.append("daily")
        raise RuntimeError("boom")

    monkeypatch.setattr(wiring, "run_daily_sync", _boom_daily)
    monkeypatch.setattr(
        wiring,
        "run_weekly_sync",
        lambda *, date_arg, no_cleanup: calls.append("weekly"),
    )

    rc = cli.main(["period", "all"])

    assert rc == 1
    assert calls == ["daily"]


def test_media_podcast_add_creates_note_with_sanitized_filename(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    cache_store = _StubMediaCacheStore()
    deps, podcasts_dir = _media_deps(
        tmp_path,
        today=date(2026, 2, 20),
        cache_store=cache_store,
    )
    monkeypatch.setattr(
        media_podcast_cmd,
        "_fetch_youtube_oembed_metadata",
        lambda _url: ("2017 Personality 01: Introduction", "Jordan B Peterson"),
    )

    rc = media_podcast_cmd.cmd_media_podcast_add(
        _media_add_args(url="https://www.youtube.com/watch?v=kYYJlNbV1OM"),
        deps=deps,
    )

    assert rc == 0
    note_path = podcasts_dir / "2017 Personality 01 - Introduction.md"
    assert note_path.exists()
    lines = note_path.read_text(encoding="utf-8").splitlines()
    assert "host: Jordan B Peterson" in lines
    assert "date: 2026-02-20" in lines
    assert "link: https://www.youtube.com/watch?v=kYYJlNbV1OM" in lines
    assert "visible: false" in lines
    assert "genre: psychology" in lines
    assert lines[-1] == "# Notes"
    assert cache_store.saved == [
        {
            "books": {"Book A": "2026-01-01"},
            "podcasts": {"2017 Personality 01 - Introduction": "2026-02-20"},
        }
    ]


def test_media_podcast_add_fails_when_note_already_exists(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    cache_store = _StubMediaCacheStore()
    deps, podcasts_dir = _media_deps(
        tmp_path, today=date(2026, 2, 20), cache_store=cache_store
    )
    existing_path = podcasts_dir / "Existing Episode.md"
    existing_content = "---\nhost: Existing\ndate: 2026-01-01\nlink: x\n---\n"
    existing_path.write_text(existing_content, encoding="utf-8")
    monkeypatch.setattr(
        media_podcast_cmd,
        "_fetch_youtube_oembed_metadata",
        lambda _url: ("Existing Episode", "Jordan B Peterson"),
    )

    rc = media_podcast_cmd.cmd_media_podcast_add(
        _media_add_args(url="https://www.youtube.com/watch?v=dup1"),
        deps=deps,
    )

    assert rc == 1
    assert existing_path.read_text(encoding="utf-8") == existing_content
    assert cache_store.saved == []


def test_media_book_annotations_import_replaces_highlights_and_keeps_reflections(
    tmp_path: Path,
) -> None:
    deps, _ = _media_deps(tmp_path)
    html_path = tmp_path / "kindle.html"
    note_path = tmp_path / "book.md"
    _write_kindle_export(html_path)
    _write_book_note(note_path)

    rc = media_books_cmd.cmd_media_book_annotations_import(
        _media_book_annotations_import_args(
            html_path=str(html_path),
            note=str(note_path),
        ),
        deps=deps,
    )

    assert rc == 0
    content = note_path.read_text(encoding="utf-8")
    assert "| PAGE | QUOTE |" in content
    assert "| LOC. | QUOTE |" in content
    assert "| **293** | First quote with a \\| pipe |" in content
    assert "| **3901** | Second quote |" in content
    assert "Old quote" not in content
    assert "- Keep this reflection" in content
    assert not html_path.exists()


def test_media_book_annotations_import_creates_missing_note_from_template(
    tmp_path: Path,
) -> None:
    deps, _ = _media_deps(tmp_path, today=date(2026, 3, 24))
    html_path = tmp_path / "kindle.html"
    note_path = tmp_path / "The Brothers Karamazov.md"
    _write_anthology_kindle_export(html_path)

    rc = media_books_cmd.cmd_media_book_annotations_import(
        _media_book_annotations_import_args(
            html_path=str(html_path),
            note=str(note_path),
        ),
        deps=deps,
    )

    assert rc == 0
    lines = note_path.read_text(encoding="utf-8").splitlines()
    assert "author: Fyodor Dostoyevsky" in lines
    assert "completed: 2026-03-24" in lines
    assert "| **73625** | Karamazov quote one |" in lines
    assert "| **512** | Karamazov quote two |" in lines


@pytest.mark.parametrize("degree", ["bsc", "msc"])
def test_grades_sync_updates_only_selected_degree(
    tmp_path: Path,
    degree: str,
) -> None:
    bsc_path = tmp_path / "bsc" / "GRADES.md"
    msc_path = tmp_path / "msc" / "GRADES.md"
    bsc_path.parent.mkdir()
    msc_path.parent.mkdir()
    _write_grades_note(bsc_path)
    _write_grades_note(msc_path)

    rc = grades_cmd.cmd_grades_sync(
        _grades_sync_args(degree),
        config=grades_cmd.GradesCommandConfig(
            bsc_grades_path=str(bsc_path),
            msc_grades_path=str(msc_path),
        ),
    )

    assert rc == 0
    selected = bsc_path if degree == "bsc" else msc_path
    other = msc_path if degree == "bsc" else bsc_path
    computed_row = "| 27.00 | 0.90 | 15 | 1 | 0 | 6 | 105 |"
    assert computed_row in selected.read_text(encoding="utf-8")
    assert computed_row not in other.read_text(encoding="utf-8")


def test_grades_sync_returns_error_when_file_is_missing(tmp_path: Path) -> None:
    rc = grades_cmd.cmd_grades_sync(
        _grades_sync_args("msc"),
        config=grades_cmd.GradesCommandConfig(
            msc_grades_path=str(tmp_path / "missing.md")
        ),
    )
    assert rc == 1


def test_grades_sync_reports_source_path_for_invalid_content(
    tmp_path: Path,
    capsys: pytest.CaptureFixture[str],
) -> None:
    path = tmp_path / "GRADES.md"
    path.write_text("## INVALID\n", encoding="utf-8")

    rc = grades_cmd.cmd_grades_sync(
        _grades_sync_args("msc"),
        config=grades_cmd.GradesCommandConfig(msc_grades_path=str(path)),
    )

    assert rc == 1
    output = capsys.readouterr().out
    assert str(path) in output
    assert "at least one '## YEAR n' section" in output


def test_cli_parser_has_expected_commands() -> None:
    parser = cli.build_parser()

    args = parser.parse_args(["session", "rename", "Retitle", "--confirm"])
    assert args.domain == "session"
    assert args.session_command == "rename"
    assert args.title == "Retitle"
    assert args.confirm is True

    args = parser.parse_args(["session", "undo", "--json"])
    assert args.session_command == "undo"
    assert args.json is True

    args = parser.parse_args(["period", "weekly", "--date", "2026-02-17"])
    assert args.domain == "period"
    assert args.period_command == "weekly"
    assert args.date == "2026-02-17"

    args = parser.parse_args(
        [
            "media",
            "book",
            "annotations",
            "import",
            "/tmp/export.html",
            "--note",
            "/tmp/book.md",
        ]
    )
    assert args.domain == "media"
    assert args.media_command == "book"
    assert args.book_command == "annotations"
    assert args.book_annotations_command == "import"
    assert args.html_path == "/tmp/export.html"
    assert args.note == "/tmp/book.md"

    args = parser.parse_args(["grades", "sync", "bsc"])
    assert args.domain == "grades"
    assert args.grades_command == "sync"
    assert args.degree == "bsc"
