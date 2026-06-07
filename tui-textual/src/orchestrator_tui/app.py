"""The Textual application: a pure presentation layer over the orchestrator CLI.

With a project id it opens straight onto that board; without one it opens the
project picker. All data comes through the injected client (the CLI seam), so
the app is driven in tests with a stub and never spawns a process.
"""

from __future__ import annotations

from typing import Optional

from textual.app import App
from textual.theme import Theme

from .screens.board import BoardScreen
from .screens.picker import PickerScreen

# Kanagawa Lotus — the light "washi" palette (warm cream, soft ink). Tunable.
KANAGAWA_LOTUS = Theme(
    name="kanagawa-lotus",
    primary="#4d699b",  # blue
    secondary="#597b75",  # aqua
    accent="#b35b79",  # sakura/violet
    foreground="#545464",  # ink
    background="#f2ecbc",  # washi cream
    surface="#e5ddb0",
    panel="#e7dba0",
    success="#6f894e",  # green
    warning="#cc6d00",  # orange
    error="#c84053",  # red
    dark=False,
)


class OrchestratorTUI(App):
    TITLE = "task-orchestrator"

    CSS = """
    Tree {
        border: round $primary;
        border-title-color: $primary;
        background: $surface;
        padding: 0 1;
        margin: 1 1;
    }
    """

    def __init__(self, client, project_id: Optional[str] = None) -> None:
        super().__init__()
        self._client = client
        self._project_id = project_id

    def on_mount(self) -> None:
        self.register_theme(KANAGAWA_LOTUS)
        self.theme = "kanagawa-lotus"
        if self._project_id:
            self.push_screen(BoardScreen(self._client.board(self._project_id), self._client))
        else:
            self.push_screen(PickerScreen(self._client))
