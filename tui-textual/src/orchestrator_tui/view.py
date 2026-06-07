"""Row labels for the board — status + priority badges, Kanagawa Lotus colors.

Pure (Rich Text in, no Textual), so the styling is unit-tested without an app.
"""

from __future__ import annotations

from rich.text import Text

# Kanagawa Lotus accents (the light "washi" palette the user runs).
_STATUS_STYLE = {
    "NEW": "#4d699b",  # lotus blue
    "ACTIVE": "#6f894e",  # lotus green
    "CLOSED": "#716e61",  # lotus gray (muted/done)
    "BLOCKED": "#cc6d00",  # lotus orange
    "WILL_NOT_IMPLEMENT": "#c84053",  # lotus red
}
_PRIORITY_STYLE = {
    "HIGH": "#c84053",
    "MEDIUM": "#cc6d00",
    "LOW": "#716e61",
}


def _label(name: str, status: str, priority: str) -> Text:
    text = Text()
    text.append(name, style="bold")
    if status:
        text.append("  ")
        text.append(status, style=_STATUS_STYLE.get(status, ""))
    if priority:
        text.append(" · ")
        text.append(priority, style=_PRIORITY_STYLE.get(priority, ""))
    return text


def task_label(task: dict) -> Text:
    return _label(task["title"], task.get("status", ""), task.get("priority", ""))


def feature_label(feature: dict) -> Text:
    return _label(feature["name"], feature.get("status", ""), feature.get("priority", ""))
