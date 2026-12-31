"""Frontmatter update helpers for daily note orchestration."""

from __future__ import annotations

from sync.contracts.status import SleepPayload


# The keys the sync writes, in the order they open the frontmatter. Every other
# line is the owner's and stays as it is.
OWNED_KEYS = ("study", "sleep", "workout", "stretch")


def _sleep_minutes_from_payload(sleep_data: SleepPayload) -> float:
    return float(sleep_data.sleep_min)


def update_frontmatter(
    final_lines: list[str],
    study_str: str,
    workout_done: bool,
    stretch_done: bool,
    sleep_data: SleepPayload | None,
) -> tuple[list[str], dict[str, str]]:
    """
    Update YAML frontmatter in final_lines with study time and status flags.

    Args:
        final_lines: Lines of the note (modified in place and returned)
        study_str: Formatted study time string
        workout_done: Whether workout was completed
        stretch_done: Whether stretch was completed
        sleep_data: Sleep data dict or None

    Returns:
        Tuple of (updated lines, dict of changed metrics {key: new_value})
    """
    changes: dict[str, str] = {}

    first_dash_idx = -1
    second_dash_idx = -1
    for i, line in enumerate(final_lines):
        if line.strip() == "---":
            if first_dash_idx == -1:
                first_dash_idx = i
            elif second_dash_idx == -1:
                second_dash_idx = i
                break

    if (
        first_dash_idx == -1
        or second_dash_idx == -1
        or second_dash_idx <= first_dash_idx
    ):
        return final_lines, changes

    owned: dict[str, str] = {}
    others: list[str] = []
    for line in final_lines[first_dash_idx + 1 : second_dash_idx]:
        key, separator, value = line.partition(":")
        if separator and key in OWNED_KEYS:
            owned[key] = value.strip()
        else:
            others.append(line)

    values = {
        "study": study_str,
        "workout": "true" if workout_done else owned.get("workout") or "false",
        "stretch": "true" if stretch_done else owned.get("stretch") or "false",
    }
    if sleep_data is not None:
        total_min = _sleep_minutes_from_payload(sleep_data)
        hours = int(total_min) // 60
        mins = int(total_min) % 60
        values["sleep"] = f"{hours}h{mins:02d}m" if mins else f"{hours}h"

    for key, value in values.items():
        if owned.get(key, "") != value:
            changes[key] = value
        owned[key] = value

    owned_lines = [
        f"{key}: {owned[key]}".rstrip() for key in OWNED_KEYS if key in owned
    ]
    return (
        final_lines[: first_dash_idx + 1]
        + owned_lines
        + others
        + final_lines[second_dash_idx:],
        changes,
    )
