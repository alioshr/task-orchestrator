"""Project picker: choose which project's board to open."""

from __future__ import annotations

from textual.app import ComposeResult
from textual.screen import Screen
from textual.widgets import Footer, Header, Label, ListItem, ListView

from .board import BoardScreen


class PickerScreen(Screen):
    BINDINGS = [("q", "app.quit", "Quit")]

    def __init__(self, client) -> None:
        super().__init__()
        self._client = client
        self._projects: list[dict] = []

    def compose(self) -> ComposeResult:
        self._projects = self._client.list_projects()
        yield Header()
        yield ListView(*(ListItem(Label(p["name"])) for p in self._projects))
        yield Footer()

    def on_mount(self) -> None:
        self.query_one(ListView).focus()

    def on_list_view_selected(self, event: ListView.Selected) -> None:
        index = event.list_view.index
        if index is None:
            return
        project = self._projects[index]
        self.app.push_screen(BoardScreen(self._client.board(project["id"]), self._client))
