"""Read-only board: features as top-level nodes, their tasks nested beneath.

Selecting a node opens its detail (sections), fetched through the client.
"""

from __future__ import annotations

from textual.app import ComposeResult
from textual.screen import Screen
from textual.widgets import Footer, Header, Tree

from ..view import feature_label, task_label
from .detail import DetailScreen


class BoardScreen(Screen):
    BINDINGS = [("q", "app.quit", "Quit")]

    def __init__(self, board: dict, client) -> None:
        super().__init__()
        self._board = board
        self._client = client

    def compose(self) -> ComposeResult:
        project = self._board.get("project", {})
        tree: Tree = Tree(project.get("name", "Board"))
        tree.border_title = project.get("name", "Board")
        tree.show_root = False
        tree.root.expand()
        for feature in self._board.get("features", []):
            node = tree.root.add(
                feature_label(feature),
                data={"kind": "feature", "id": feature["id"]},
                expand=True,
            )
            for task in feature.get("tasks", []):
                node.add_leaf(task_label(task), data={"kind": "task", "id": task["id"]})
        yield Header()
        yield tree
        yield Footer()

    def on_mount(self) -> None:
        self.query_one(Tree).focus()

    def on_tree_node_selected(self, event: Tree.NodeSelected) -> None:
        data = event.node.data
        if not data:
            return
        if data["kind"] == "task":
            detail = self._client.task_detail(data["id"])
        else:
            detail = self._client.feature_detail(data["id"])
        self.app.push_screen(DetailScreen(detail, data["kind"]))
