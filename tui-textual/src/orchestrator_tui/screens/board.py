"""Read-only board: features as top-level nodes, their tasks nested beneath."""

from __future__ import annotations

from textual.app import ComposeResult
from textual.screen import Screen
from textual.widgets import Footer, Header, Tree


class BoardScreen(Screen):
    BINDINGS = [("q", "app.quit", "Quit")]

    def __init__(self, board: dict) -> None:
        super().__init__()
        self._board = board

    def compose(self) -> ComposeResult:
        project = self._board.get("project", {})
        tree: Tree = Tree(project.get("name", "Board"))
        tree.root.expand()
        for feature in self._board.get("features", []):
            node = tree.root.add(feature["name"], expand=True)
            for task in feature.get("tasks", []):
                node.add_leaf(task["title"])
        yield Header()
        yield tree
        yield Footer()
