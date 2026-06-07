"""Read-only board: features as top-level nodes, their tasks nested beneath."""

from __future__ import annotations

from textual.app import ComposeResult
from textual.screen import Screen
from textual.widgets import Footer, Header, Tree

from ..view import feature_label, task_label


class BoardScreen(Screen):
    BINDINGS = [("q", "app.quit", "Quit")]

    def __init__(self, board: dict) -> None:
        super().__init__()
        self._board = board

    def compose(self) -> ComposeResult:
        project = self._board.get("project", {})
        tree: Tree = Tree(project.get("name", "Board"))
        tree.border_title = project.get("name", "Board")
        tree.show_root = False
        tree.root.expand()
        for feature in self._board.get("features", []):
            node = tree.root.add(feature_label(feature), expand=True)
            for task in feature.get("tasks", []):
                node.add_leaf(task_label(task))
        yield Header()
        yield tree
        yield Footer()
