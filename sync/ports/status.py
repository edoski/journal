"""Daily status source port."""

from __future__ import annotations

import datetime
from typing import Protocol

from sync.contracts.status import SleepPayload, TrainingStatus


class DailyStatusSource(Protocol):
    """Loads daily training and sleep status payloads."""

    def target_days(self, anchor_day: datetime.date) -> tuple[datetime.date, ...]:
        """Resolve all days that should be synced for this run."""
        ...

    def load_training(self, day: datetime.date) -> TrainingStatus:
        """Load training payloads and completion state for a day."""
        ...

    def load_sleep(self, day: datetime.date) -> SleepPayload | None:
        """Load sleep payload for a day if available."""
        ...

    def confirm_written(self, day: datetime.date) -> None:
        """Every note that needs the day's payloads has them: stop keeping them."""
        ...
