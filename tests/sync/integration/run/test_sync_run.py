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
        self.journal = journal
        run = self

        class Today(date):
            @classmethod
            def today(cls) -> date:
                return FRIDAY

        class Sessions:
            def load_sessions(self, day: date, _schedule: object) -> list[str]:
                return ["session"] if day in run.sessions else []

        class Status:
            def target_days(self, day: date) -> tuple[date, ...]:
                return (*run.phone_days, day)

        class Schedule:
            def resolve_day(self, _day: date) -> None:
                return None

        class Service:
            def __init__(self, **_kwargs: object) -> None:
                pass

            def sync_day(self, day: date, _sessions: list[str]) -> bool:
                if day in run.broken:
                    raise OSError("unreadable note")
                run.synced.append(day.isoformat())
                return True

        def period(name: str):
            def record(**kwargs: object) -> None:
                run.synced.append(" ".join([name, *map(str, kwargs.values())]))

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
