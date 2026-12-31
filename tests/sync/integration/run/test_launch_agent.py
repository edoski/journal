"""The job that runs the sync: what sets it off, and when."""

from __future__ import annotations

import plistlib
from pathlib import Path

AGENT = (
    Path(__file__).resolve().parents[4]
    / "macos"
    / "LaunchAgents"
    / "com.edo.journal.sync.plist"
)


def test_sync_runs_on_changes_and_hourly() -> None:
    agent = plistlib.loads(AGENT.read_bytes())

    assert agent["ProgramArguments"] == [
        "/Applications/Journal.app/Contents/MacOS/Journal",
        "--run",
        "period",
        "all",
    ]
    # The -shm file stays out: the sync's own reads touch it.
    assert [Path(path).name for path in agent["WatchPaths"]] == [
        "CoreData.sqlite",
        "CoreData.sqlite-wal",
        "JournalSync",
        "finance.sqlite3",
    ]
    assert agent["StartCalendarInterval"] == {"Minute": 0}
    assert "StartInterval" not in agent
    assert "KeepAlive" not in agent
