"""Runtime wiring and period sync runners."""

from __future__ import annotations

import datetime
import os
from collections.abc import Callable
from dataclasses import dataclass
from functools import partial

from sync.adapters.storage_bootstrap import bootstrap_storage_layout
from sync.adapters.finance_store import FinanceStoreSource
from sync.adapters.flow_sessions import FlowStudySessionSource
from sync.adapters.icloud_status import ICloudDailyStatusSource
from sync.adapters.json_daily_state import JsonDailyTrainingStateStore
from sync.adapters.json_last_sync import JsonLastSyncStore
from sync.adapters.json_media_cache import JsonMediaDateCacheStore
from sync.adapters.markdown_daily_aggregates import MarkdownDailyAggregateSource
from sync.adapters.markdown_notes import MarkdownNoteStore
from sync.adapters.markdown_schedule import MarkdownScheduleSource
from sync.adapters.obsidian_media import ObsidianMediaSource
from sync.application.daily_sync_service import TRAINING_KEEP_DAYS, DailySyncService
from sync.application.period_sync_service import PeriodSyncService
from sync.dates import daterange, iso_week_range
from sync.log import get_logger
from sync.periods.runtime import journal_path
from sync.periods.windows import (
    build_year_window,
    resolve_month_window,
    resolve_week_window,
)

logger = get_logger(__name__)


def _build_period_sync_service() -> PeriodSyncService:
    note_store = MarkdownNoteStore()
    return PeriodSyncService(
        note_store=note_store,
        aggregate_source=MarkdownDailyAggregateSource(),
        media_source=ObsidianMediaSource(
            media_cache_store=JsonMediaDateCacheStore(),
            note_store=note_store,
        ),
        finance_source=FinanceStoreSource(),
    )


@dataclass(frozen=True)
class DailyRun:
    """What one daily sync covered."""

    day: datetime.date
    written: tuple[datetime.date, ...]
    failed: bool
    caught_up_from: datetime.date | None
    status_source: ICloudDailyStatusSource

    @property
    def past_days(self) -> tuple[datetime.date, ...]:
        return tuple(day for day in self.written if day != self.day)

    def confirm(self) -> None:
        """Let go of the phone's files: every note that needs them is written."""
        for day in self.written:
            self.status_source.confirm_written(day)


def _days_to_catch_up(
    day: datetime.date,
    last_sync: datetime.date | None,
    history_begins: datetime.date | None,
) -> set[datetime.date]:
    """Past days that may still have something to take in.

    A day is complete only once a sync has run after it: Flow can be quit too late,
    or the Mac be asleep. Yesterday stays in, for a session that ran past midnight.
    Days before Flow's history begins stay out: after a reset it would empty them.
    """
    if history_begins is None:
        return set()
    yesterday = day - datetime.timedelta(days=1)
    oldest = day - datetime.timedelta(days=TRAINING_KEEP_DAYS - 1)
    first = max(oldest, history_begins, min(last_sync or oldest, yesterday))
    return set(daterange(first, yesterday))


def run_daily_sync() -> DailyRun:
    """Sync today, and the past days that need it, each on its own."""
    bootstrap_storage_layout()
    day = datetime.date.today()
    schedule_source = MarkdownScheduleSource()
    session_source = FlowStudySessionSource()
    status_source = ICloudDailyStatusSource()
    service = DailySyncService(
        note_store=MarkdownNoteStore(),
        status_source=status_source,
        training_state_store=JsonDailyTrainingStateStore(),
    )

    phone_days = set(status_source.target_days(day))
    last_sync = JsonLastSyncStore().load()
    catch_up = _days_to_catch_up(day, last_sync, session_source.first_session_day())
    written: list[datetime.date] = []
    failed = False
    for run_day in sorted(phone_days | catch_up | {day}):
        try:
            day_schedule = schedule_source.resolve_day(run_day)
            sessions = session_source.load_sessions(run_day, day_schedule)
            wanted = run_day == day or run_day in phone_days or bool(sessions)
            if not wanted and not os.path.exists(journal_path(f"{run_day}.md")):
                continue
            if service.sync_day(run_day, sessions) is None:
                logger.warning("%s was not written; the next sync tries again", run_day)
                failed = failed or run_day != day
                continue
        except Exception:
            if run_day == day:
                raise
            logger.exception("Could not sync %s; going on without it", run_day)
            failed = True
            continue
        written.append(run_day)
    return DailyRun(
        day=day,
        written=tuple(written),
        failed=failed,
        caught_up_from=last_sync,
        status_source=status_source,
    )


def _run_past_periods(run: DailyRun) -> bool:
    """Sync the weeks, months and years, now over, that the past days belong to."""
    this_week = iso_week_range(run.day)[0]
    weeks = {iso_week_range(day)[0] for day in run.past_days} - {this_week}
    months = {f"{day:%Y-%m}" for day in run.past_days} - {f"{run.day:%Y-%m}"}
    years = {day.year for day in run.past_days} - {run.day.year}
    periods: list[tuple[str, Callable[[], None]]] = [
        *(
            (
                f"week of {week}",
                partial(run_weekly_sync, date_arg=f"{week}", no_cleanup=True),
            )
            for week in sorted(weeks)
        ),
        *(
            (month, partial(run_monthly_sync, month_arg=month, no_cleanup=True))
            for month in sorted(months)
        ),
        *(
            (f"{year}", partial(run_yearly_sync, year_arg=f"{year}"))
            for year in sorted(years)
        ),
    ]
    succeeded = True
    for name, sync in periods:
        try:
            sync()
        except Exception:
            logger.exception("Could not sync %s; going on without it", name)
            succeeded = False
    return succeeded


def run_all_sync() -> bool:
    """Sync every note that needs it; False when something past could not be."""
    run = run_daily_sync()
    periods_done = _run_past_periods(run)
    if periods_done:
        run.confirm()
    run_weekly_sync(date_arg=None, no_cleanup=False)
    run_monthly_sync(month_arg=None, no_cleanup=False)
    run_yearly_sync(year_arg=None)
    if run.failed or not periods_done:
        return False
    JsonLastSyncStore().advance(run.day, since=run.caught_up_from)
    return True


def run_weekly_sync(
    *,
    date_arg: str | None,
    no_cleanup: bool,
) -> None:
    bootstrap_storage_layout()

    today = datetime.date.today()
    if date_arg:
        target_date = datetime.datetime.strptime(date_arg, "%Y-%m-%d").date()
    else:
        target_date = today

    window = resolve_week_window(target_date, execution_date=today)
    note_path = journal_path(window.filename)

    service = _build_period_sync_service()
    cleanup_previous_runner: Callable[[], None] | None = None
    if not no_cleanup:
        previous_date = window.previous_start.isoformat()

        def run_previous_cleanup() -> None:
            run_weekly_sync(date_arg=previous_date, no_cleanup=True)

        cleanup_previous_runner = run_previous_cleanup

    service.sync_week(
        window,
        note_path,
        cleanup_previous=not no_cleanup,
        cleanup_previous_runner=cleanup_previous_runner,
    )


def run_monthly_sync(
    *,
    month_arg: str | None,
    no_cleanup: bool,
) -> None:
    bootstrap_storage_layout()

    today = datetime.date.today()
    year, month = (
        map(int, month_arg.split("-"))
        if month_arg is not None
        else (today.year, today.month)
    )
    window = resolve_month_window(year, month, execution_date=today)
    note_path = journal_path(window.filename)

    service = _build_period_sync_service()
    cleanup_previous_runner: Callable[[], None] | None = None
    if not no_cleanup:
        previous_month = f"{window.previous_year}-{window.previous_month:02d}"

        def run_previous_cleanup() -> None:
            run_monthly_sync(month_arg=previous_month, no_cleanup=True)

        cleanup_previous_runner = run_previous_cleanup

    service.sync_month(
        window,
        note_path,
        cleanup_previous=not no_cleanup,
        cleanup_previous_runner=cleanup_previous_runner,
    )


def run_yearly_sync(
    *,
    year_arg: str | None,
) -> None:
    bootstrap_storage_layout()

    today = datetime.date.today()
    year = int(year_arg) if year_arg else today.year

    window = build_year_window(year, target_date=today)
    note_path = journal_path(window.filename)

    _build_period_sync_service().sync_year(window, note_path)
