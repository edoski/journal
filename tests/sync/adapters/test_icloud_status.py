"""Contract tests for ICloudDailyStatusSource adapter."""

from __future__ import annotations

import datetime
import json

from sync.adapters.icloud_status import ICloudDailyStatusSource
from sync.contracts.status import TrainingStatus


def _payload_files(payloads):
    def fake_read_status_files(name: str):
        success, payload, path = payloads[name]
        if not success or payload is None or path is None:
            return []
        return [(payload, path)]

    return fake_read_status_files


def test_target_days_stages_payload_dates_and_anchor(monkeypatch):
    anchor_day = datetime.date(2026, 2, 13)
    payloads = {
        "workout_status.json": (
            True,
            {"date": "2026-02-12", "start": "18:00"},
            "/tmp/w",
        ),
        "stretching_status.json": (False, None, None),
        "sleep_status.json": (
            True,
            {
                "date": "2026-02-12",
                "start": "2026-02-11T23:30:00+0000",
                "end": "2026-02-12T06:30:00+0000",
                "sleep_min": 420,
                "awake_min": 15,
            },
            "/tmp/s",
        ),
    }
    read_calls: list[str] = []

    def fake_read_status_files(name: str):
        read_calls.append(name)
        success, payload, path = payloads[name]
        if not success or payload is None or path is None:
            return []
        return [(payload, path)]

    monkeypatch.setattr(
        "sync.adapters.icloud_status._read_status_files",
        fake_read_status_files,
    )
    finalized: list[tuple[str, str | None]] = []
    monkeypatch.setattr(
        "sync.adapters.icloud_status._finalize_status_file",
        lambda filename, path: finalized.append((filename, path)),
    )
    quarantined: list[tuple[str, str | None]] = []
    monkeypatch.setattr(
        "sync.adapters.icloud_status._quarantine_status_file",
        lambda filename, path: quarantined.append((filename, path)),
    )

    adapter = ICloudDailyStatusSource()
    days = adapter.target_days(anchor_day)

    assert days == (
        datetime.date(2026, 2, 12),
        datetime.date(2026, 2, 13),
    )
    assert read_calls == [
        "workout_status.json",
        "stretching_status.json",
        "sleep_status.json",
    ]
    assert finalized == []
    adapter.confirm_written(anchor_day)
    assert finalized == []
    adapter.confirm_written(datetime.date(2026, 2, 12))
    assert finalized == [
        ("workout_status.json", "/tmp/w"),
        ("sleep_status.json", "/tmp/s"),
    ]
    assert quarantined == []

    backfill_training = adapter.load_training(datetime.date(2026, 2, 12))
    today_training = adapter.load_training(datetime.date(2026, 2, 13))
    assert isinstance(backfill_training, TrainingStatus)
    assert backfill_training.workout_done is True
    assert today_training.workout_done is False
    assert adapter.load_sleep(datetime.date(2026, 2, 12)) is not None
    assert adapter.load_sleep(datetime.date(2026, 2, 13)) is None
    assert len(read_calls) == 3


def test_target_days_quarantines_future_dated_payload(monkeypatch):
    anchor_day = datetime.date(2026, 2, 13)
    payloads = {
        "workout_status.json": (
            True,
            {"date": "2026-02-14", "start": "18:00"},
            "/tmp/w",
        ),
        "stretching_status.json": (False, None, None),
        "sleep_status.json": (False, None, None),
    }
    monkeypatch.setattr(
        "sync.adapters.icloud_status._read_status_files",
        _payload_files(payloads),
    )
    finalized: list[tuple[str, str | None]] = []
    monkeypatch.setattr(
        "sync.adapters.icloud_status._finalize_status_file",
        lambda filename, path: finalized.append((filename, path)),
    )
    quarantined: list[tuple[str, str | None]] = []
    monkeypatch.setattr(
        "sync.adapters.icloud_status._quarantine_status_file",
        lambda filename, path: quarantined.append((filename, path)),
    )

    adapter = ICloudDailyStatusSource()
    assert adapter.target_days(anchor_day) == (anchor_day,)
    assert quarantined == [("workout_status.json", "/tmp/w")]
    assert finalized == []
    assert adapter.load_training(datetime.date(2026, 2, 14)).workout_done is False


def test_target_days_is_idempotent_per_anchor_day(monkeypatch):
    anchor_day = datetime.date(2026, 2, 13)
    payloads = {
        "workout_status.json": (
            True,
            {"date": "2026-02-12", "start": "18:00"},
            "/tmp/w",
        ),
        "stretching_status.json": (False, None, None),
        "sleep_status.json": (False, None, None),
    }
    read_calls: list[str] = []

    def fake_read_status_files(name: str):
        read_calls.append(name)
        success, payload, path = payloads[name]
        if not success or payload is None or path is None:
            return []
        return [(payload, path)]

    monkeypatch.setattr(
        "sync.adapters.icloud_status._read_status_files",
        fake_read_status_files,
    )
    finalized: list[tuple[str, str | None]] = []
    monkeypatch.setattr(
        "sync.adapters.icloud_status._finalize_status_file",
        lambda filename, path: finalized.append((filename, path)),
    )

    adapter = ICloudDailyStatusSource()
    first = adapter.target_days(anchor_day)
    second = adapter.target_days(anchor_day)

    assert first == second == (datetime.date(2026, 2, 12), anchor_day)
    assert read_calls == [
        "workout_status.json",
        "stretching_status.json",
        "sleep_status.json",
    ]
    assert finalized == []


def test_payload_outlives_a_sync_that_fails_before_the_note(monkeypatch, tmp_path):
    inbox = tmp_path / "inbox"
    pending = tmp_path / "pending"
    inbox.mkdir()
    module = "sync.adapters.icloud_status."
    monkeypatch.setattr(module + "ICLOUD_JOURNALSYNC_DIR", str(inbox))
    monkeypatch.setattr(module + "STATUS_STAGING_DIR", str(pending))
    monkeypatch.setattr(module + "STATUS_INVALID_DIR", str(tmp_path / "invalid"))
    day = datetime.date(2026, 2, 13)
    entries = [{"date": "2026-02-12"}, {"date": "2026-02-13"}]
    (inbox / "workout_status.json").write_text(json.dumps(entries))

    ICloudDailyStatusSource().target_days(day)  # this run writes no note
    assert len(list(pending.iterdir())) == 1

    retry = ICloudDailyStatusSource()
    retry.target_days(day)
    assert retry.load_training(day).workout_done is True
    retry.confirm_written(datetime.date(2026, 2, 12))
    assert len(list(pending.iterdir())) == 1
    retry.confirm_written(day)
    assert list(pending.iterdir()) == []


def test_valid_entries_before_an_invalid_one_still_reach_their_day(
    monkeypatch, tmp_path
):
    inbox = tmp_path / "inbox"
    inbox.mkdir()
    module = "sync.adapters.icloud_status."
    monkeypatch.setattr(module + "ICLOUD_JOURNALSYNC_DIR", str(inbox))
    monkeypatch.setattr(module + "STATUS_STAGING_DIR", str(tmp_path / "pending"))
    monkeypatch.setattr(module + "STATUS_INVALID_DIR", str(tmp_path / "invalid"))
    entries = [{"date": "2026-02-10"}, {"date": "2026-02-14"}]
    (inbox / "workout_status.json").write_text(json.dumps(entries))

    adapter = ICloudDailyStatusSource()
    day = datetime.date(2026, 2, 13)
    assert adapter.target_days(day) == (datetime.date(2026, 2, 10), day)
    assert adapter.load_training(datetime.date(2026, 2, 10)).workout_done is True
    assert len(list((tmp_path / "invalid").iterdir())) == 1
