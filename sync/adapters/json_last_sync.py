"""The day of the last sync that wrote everything it had to."""

from __future__ import annotations

import datetime
import os

from sync.config import PATHS
from sync.log import get_logger

from .json_cache_common import atomic_write_json, load_json_or_none

logger = get_logger(__name__)

LAST_SYNC_PATH = os.path.join(PATHS.daily_state_dir, "last_sync.json")


class JsonLastSyncStore:
    """Remembers where the next sync has to catch up from."""

    def __init__(self, *, path: str | None = None) -> None:
        self._path = path or LAST_SYNC_PATH

    def load(self) -> datetime.date | None:
        """Return the day, or None when it is not known."""
        try:
            payload = load_json_or_none(self._path)
            if payload is None:
                return None
            if isinstance(payload, dict) and isinstance(payload.get("day"), str):
                return datetime.date.fromisoformat(payload["day"])
            raise ValueError("expected an object with a day")
        except ValueError as exc:
            logger.warning("Ignoring %s: %s", self._path, exc)
            return None

    def save(self, day: datetime.date) -> None:
        atomic_write_json(self._path, {"day": day.isoformat()})

    def advance(self, day: datetime.date, *, since: datetime.date | None) -> None:
        """Move on to the day, unless a rewind meanwhile asked for an earlier one."""
        if self.load() == since:
            self.save(day)

    def rewind(self, day: datetime.date) -> None:
        """Have the next sync take the day in again."""
        last = self.load()
        if last is not None and day < last:
            self.save(day)
