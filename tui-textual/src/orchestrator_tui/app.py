"""The Textual application: a pure presentation layer over the orchestrator CLI.

With a project id it opens straight onto that board; without one it opens the
project picker. All data comes through the injected client (the CLI seam), so
the app is driven in tests with a stub and never spawns a process.
"""

from __future__ import annotations

from typing import Optional

from textual.app import App

from .screens.board import BoardScreen
from .screens.picker import PickerScreen


class OrchestratorTUI(App):
    TITLE = "task-orchestrator"

    def __init__(self, client, project_id: Optional[str] = None) -> None:
        super().__init__()
        self._client = client
        self._project_id = project_id

    def on_mount(self) -> None:
        if self._project_id:
            self.push_screen(BoardScreen(self._client.board(self._project_id)))
        else:
            self.push_screen(PickerScreen(self._client))
