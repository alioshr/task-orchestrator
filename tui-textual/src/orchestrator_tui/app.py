"""The Textual application: a pure presentation layer over the orchestrator CLI.

With a project id it opens straight onto that board; without one it opens the
project picker. All data comes through the injected client (the CLI seam), so
the app is driven in tests with a stub and never spawns a process.
"""

from __future__ import annotations

from typing import Iterable, Optional

from textual.app import App, SystemCommand
from textual.screen import Screen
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

    def get_system_commands(self, screen: Screen) -> Iterable[SystemCommand]:
        yield from super().get_system_commands(screen)
        if not isinstance(screen, BoardScreen):
            return
        yield SystemCommand("New feature", "Create a feature", screen.action_new_feature)
        yield SystemCommand(
            "New task", "Create a task under the cursor's feature", screen.action_new_task
        )
        yield SystemCommand("Edit card", "Edit the highlighted card", screen.action_edit)
        yield SystemCommand(
            "Mark active", "Move the highlighted card to ACTIVE",
            lambda: screen.action_quick_move("ACTIVE"),
        )
        yield SystemCommand(
            "Close card", "Move the highlighted card to CLOSED",
            lambda: screen.action_quick_move("CLOSED"),
        )
        yield SystemCommand(
            "Abandon card", "Move the highlighted card to WILL_NOT_IMPLEMENT",
            lambda: screen.action_quick_move("WILL_NOT_IMPLEMENT"),
        )
        yield SystemCommand("Revert card", "Revert the highlighted card one step", screen.action_revert)
        yield SystemCommand("Refresh board", "Reload the board from the daemon", screen.action_refresh)
