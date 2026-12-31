"""Which days and periods one `period all` covers, and what it does when one fails."""

from __future__ import annotations

from datetime import date
from pathlib import Path

import pytest

import sync.run.__main__ as cli
from sync.adapters.json_last_sync import JsonLastSyncStore
from sync.run import wiring

FRIDAY = date(2027, 1, 1)


class Run:
    """The wiring with its integrations faked, recording what was synced."""

    def __init__(self, monkeypatch: pytest.MonkeyPatch, journal: Path) -> None:
        self.synced: list[str] = []
        self.sessions: set[date] = set()
        self.phone_days: set[date] = set()
        self.broken: set[date] = set()
        self.broken_period = ""
        self.conflicts: set[date] = set()
        self.confirmed: list[date] = []
        self.history_begins: date | None = date(2025, 1, 1)
        self.journal = journal
        run = self

        class Today(date):
            @classmethod
            def today(cls) -> date:
                return FRIDAY

        class Sessions:
            def first_session_day(self) -> date | None:
                return run.history_begins

            def load_sessions(self, day: date, _schedule: object) -> list[str]:
                return ["session"] if day in run.sessions else []

        class Status:
            def target_days(self, day: date) -> tuple[date, ...]:
                return (*run.phone_days, day)

            def confirm_written(self, day: date) -> None:
                run.confirmed.append(day)

        class Schedule:
            def resolve_day(self, _day: date) -> None:
                return None

        class Service:
            def __init__(self, **_kwargs: object) -> None:
                pass

            def sync_day(self, day: date, _sessions: list[str]) -> bool | None:
                if day in run.conflicts:
                    return None
                if day in run.broken:
                    raise OSError("unreadable note")
                run.synced.append(day.isoformat())
                return True

        def period(name: str):
            def record(**kwargs: object) -> None:
                call = " ".join([name, *map(str, kwargs.values())])
                if call == run.broken_period:
                    raise OSError("unreadable note")
                run.synced.append(call)

            return record

        monkeypatch.setattr(wiring.datetime, "date", Today)
        monkeypatch.setattr(wiring, "bootstrap_storage_layout", lambda: None)
        monkeypatch.setattr(wiring, "FlowStudySessionSource", Sessions)
        monkeypatch.setattr(wiring, "ICloudDailyStatusSource", Status)
        monkeypatch.setattr(wiring, "MarkdownScheduleSource", Schedule)
        monkeypatch.setattr(wiring, "DailySyncService", Service)
        monkeypatch.setattr(wiring, "journal_path", lambda name: str(journal / name))
        for name in ("weekly", "monthly", "yearly"):
            monkeypatch.setattr(wiring, f"run_{name}_sync", period(name))

    def all(self) -> int:
        self.synced.clear()
        self.confirmed.clear()
        return cli.main(["period", "all"])


@pytest.fixture
def run(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> Run:
    return Run(monkeypatch, tmp_path)


CURRENT = ["weekly None False", "monthly None False", "yearly None"]


def test_only_today_when_the_past_has_nothing(run: Run) -> None:
    JsonLastSyncStore().save(FRIDAY)
    assert run.all() == 0
    assert run.synced == ["2027-01-01", *CURRENT]


def test_late_evening_reaches_its_day_month_and_year(run: Run) -> None:
    JsonLastSyncStore().save(FRIDAY)
    run.sessions = {date(2026, 12, 31)}
    assert run.all() == 0
    assert run.synced == [
        "2026-12-31",
        "2027-01-01",
        "monthly 2026-12 True",
        "yearly 2026",
        *CURRENT,
    ]


def test_yesterday_is_synced_without_sessions_when_it_has_a_note(run: Run) -> None:
    JsonLastSyncStore().save(FRIDAY)
    (run.journal / "2026-12-31.md").touch()
    run.all()
    assert run.synced[:2] == ["2026-12-31", "2027-01-01"]


def test_catches_up_from_the_last_sync_that_succeeded(run: Run) -> None:
    JsonLastSyncStore().save(date(2026, 12, 26))
    run.sessions = {date(2026, 12, day) for day in (20, 25, 26, 29)}
    assert run.all() == 0
    assert run.synced[:5] == [
        "2026-12-26",
        "2026-12-29",
        "2027-01-01",
        "weekly 2026-12-21 True",
        "monthly 2026-12 True",
    ]
    assert JsonLastSyncStore().load() == FRIDAY


@pytest.mark.parametrize("last", [None, date(2026, 11, 1)])
def test_never_goes_past_the_days_training_is_kept_for(
    run: Run, last: date | None
) -> None:
    if last:
        JsonLastSyncStore().save(last)
    run.sessions = {date(2026, 12, 18), date(2026, 12, 19)}
    run.all()
    assert run.synced[0] == "2026-12-19"


def test_a_day_that_fails_holds_up_nothing_else_and_is_tried_again(run: Run) -> None:
    JsonLastSyncStore().save(date(2026, 12, 30))
    run.phone_days = {date(2026, 12, 10)}
    run.sessions = {date(2026, 12, 30), date(2026, 12, 31)}
    run.broken = {date(2026, 12, 10), date(2026, 12, 30)}
    assert run.all() == 1
    assert run.synced[:2] == ["2026-12-31", "2027-01-01"]
    assert run.synced[-3:] == CURRENT
    assert JsonLastSyncStore().load() == date(2026, 12, 30)

    run.broken = set()
    assert run.all() == 0
    assert run.synced[:3] == ["2026-12-10", "2026-12-30", "2026-12-31"]


def test_a_past_period_that_fails_holds_up_nothing_else(run: Run) -> None:
    JsonLastSyncStore().save(date(2026, 12, 26))
    run.sessions = {date(2026, 12, 26)}
    run.broken_period = "weekly 2026-12-21 True"
    assert run.all() == 1
    assert run.synced[-5:] == ["monthly 2026-12 True", "yearly 2026", *CURRENT]
    assert run.confirmed == []
    assert JsonLastSyncStore().load() == date(2026, 12, 26)

    run.broken_period = ""
    assert run.all() == 0
    assert run.confirmed == [date(2026, 12, 26), FRIDAY]


def test_a_past_day_changed_meanwhile_is_tried_again(run: Run) -> None:
    JsonLastSyncStore().save(date(2026, 12, 30))
    run.sessions = run.conflicts = {date(2026, 12, 30)}
    assert run.all() == 1
    assert run.confirmed == [FRIDAY]
    assert JsonLastSyncStore().load() == date(2026, 12, 30)


@pytest.mark.parametrize("begins", [None, FRIDAY])
def test_days_before_flows_history_are_left_alone(
    run: Run, begins: date | None
) -> None:
    run.history_begins = begins
    (run.journal / "2026-12-31.md").touch()
    assert run.all() == 0
    assert run.synced == ["2027-01-01", *CURRENT]


def test_rewind_only_goes_back() -> None:
    store = JsonLastSyncStore()
    store.rewind(date(2026, 12, 20))
    assert store.load() is None  # unknown already means every day kept
    store.save(FRIDAY)
    store.rewind(date(2026, 12, 20))
    store.rewind(date(2026, 12, 25))
    assert store.load() == date(2026, 12, 20)


def test_an_undo_during_the_run_is_taken_in_by_the_next(
    run: Run, monkeypatch: pytest.MonkeyPatch
) -> None:
    JsonLastSyncStore().save(FRIDAY)
    undone = date(2026, 12, 22)
    (run.journal / f"{undone}.md").touch()
    monkeypatch.setattr(
        wiring, "run_yearly_sync", lambda **_: JsonLastSyncStore().rewind(undone)
    )
    assert run.all() == 0
    assert JsonLastSyncStore().load() == undone

    monkeypatch.setattr(wiring, "run_yearly_sync", lambda **_: None)
    assert run.all() == 0
    assert run.synced[0] == "2026-12-22"
    assert JsonLastSyncStore().load() == FRIDAY


def test_stops_when_today_cannot_be_synced(run: Run) -> None:
    run.broken = {FRIDAY}
    assert run.all() == 1
    assert run.synced == []
    assert JsonLastSyncStore().load() is None


def test_an_unreadable_last_sync_counts_as_unknown(tmp_path: Path) -> None:
    path = tmp_path / "last_sync.json"
    for text in ("{", "[]", '{"day": "soon"}'):
        path.write_text(text)
        assert JsonLastSyncStore(path=str(path)).load() is None
