"""Master-detail board: a left Tree of features/tasks, a right pane that re-renders
the highlighted card's sections live as the cursor moves.

Features are top-level nodes, their tasks nested beneath. Single keys quick-move
(a/x/w/N) or revert (b) the node under the cursor, then reload from the daemon.
"""

from __future__ import annotations

from textual.app import ComposeResult
from textual.containers import Horizontal
from textual.screen import Screen
from textual.widgets import Footer, Header, Tree

from ..detail_pane import DetailPane
from ..view import feature_label, task_label
from .edit import EditScreen


def _fields_only(payload: dict) -> dict:
    """Strip edit-only keys so a modal payload can seed a create."""
    return {k: v for k, v in payload.items() if k not in ("version", "sections")}


class BoardScreen(Screen):
    CSS = """
    BoardScreen Horizontal { height: 1fr; }
    BoardScreen Tree { width: 2fr; }
    BoardScreen DetailPane {
        width: 3fr;
        border: round $secondary;
        border-title-color: $secondary;
        background: $surface;
        padding: 0 1;
        margin: 1 1 1 0;
    }
    """

    BINDINGS = [
        ("q", "app.quit", "Quit"),
        ("e", "edit", "Edit"),
        ("n", "new_feature", "New feature"),
        ("plus", "new_task", "New task"),
        ("a", "quick_move('ACTIVE')", "→Active"),
        ("x", "quick_move('CLOSED')", "→Closed"),
        ("w", "quick_move('WILL_NOT_IMPLEMENT')", "→Won't"),
        ("N", "quick_move('NEW')", "→New"),
        ("b", "revert", "Revert"),
    ]

    def __init__(self, board: dict, client) -> None:
        super().__init__()
        self._board = board
        self._client = client

    def compose(self) -> ComposeResult:
        name = self._board.get("project", {}).get("name", "Board")
        tree: Tree = Tree(name)
        tree.border_title = name
        tree.show_root = False
        self._populate(tree)
        pane = DetailPane()
        pane.border_title = "Detail"
        yield Header()
        with Horizontal():
            yield tree
            yield pane
        yield Footer()

    def _populate(self, tree: Tree) -> None:
        tree.root.expand()
        for feature in self._board.get("features", []):
            node = tree.root.add(
                feature_label(feature),
                data={"kind": "feature", "id": feature["id"], "version": feature.get("version")},
                expand=True,
            )
            for task in feature.get("tasks", []):
                node.add_leaf(
                    task_label(task),
                    data={
                        "kind": "task",
                        "id": task["id"],
                        "version": task.get("version"),
                        "feature_id": feature["id"],
                    },
                )

    def on_mount(self) -> None:
        self.query_one(Tree).focus()

    def _reload(self) -> None:
        self._board = self._client.board(self._board["project"]["id"])
        tree = self.query_one(Tree)
        tree.clear()
        self._populate(tree)

    def on_tree_node_highlighted(self, event: Tree.NodeHighlighted) -> None:
        self._show_detail(event.node.data)

    def on_tree_node_selected(self, event: Tree.NodeSelected) -> None:
        self._show_detail(event.node.data)

    def _show_detail(self, data: dict | None) -> None:
        if not data:
            return
        if data["kind"] == "task":
            detail = self._client.task_detail(data["id"])
        else:
            detail = self._client.feature_detail(data["id"])
        self.query_one(DetailPane).show(detail, data["kind"])

    def action_quick_move(self, status: str) -> None:
        data = self._cursor_data()
        if not data:
            return
        self._client.move(data["kind"], data["id"], status, data["version"])
        self._reload()

    def action_revert(self) -> None:
        data = self._cursor_data()
        if not data:
            return
        self._client.revert(data["kind"], data["id"], data["version"])
        self._reload()

    def action_edit(self) -> None:
        data = self._cursor_data()
        if not data:
            return
        kind = data["kind"]
        if kind == "task":
            detail = self._client.task_detail(data["id"])
        else:
            detail = self._client.feature_detail(data["id"])

        def submit(payload: dict | None) -> None:
            if payload is None:
                return
            if kind == "task":
                self._client.edit_task(data["id"], payload)
            else:
                self._client.edit_feature(data["id"], payload)
            self._reload()

        self.app.push_screen(EditScreen(detail, kind), submit)

    def action_new_feature(self) -> None:
        detail = {"feature": {"priority": "MEDIUM"}, "sections": []}

        def submit(payload: dict | None) -> None:
            if payload is None:
                return
            fields = _fields_only(payload)
            if not str(fields.get("name", "")).strip():
                return
            self._client.create_feature(self._board["project"]["id"], fields)
            self._reload()

        self.app.push_screen(EditScreen(detail, "feature"), submit)

    def action_new_task(self) -> None:
        data = self._cursor_data()
        if not data:
            return
        feature_id = data["id"] if data["kind"] == "feature" else data.get("feature_id")
        if not feature_id:
            return
        detail = {"task": {"priority": "MEDIUM", "complexity": 1}, "sections": []}

        def submit(payload: dict | None) -> None:
            if payload is None:
                return
            fields = _fields_only(payload)
            if not str(fields.get("title", "")).strip():
                return
            self._client.create_task(feature_id, fields)
            self._reload()

        self.app.push_screen(EditScreen(detail, "task"), submit)

    def _cursor_data(self) -> dict | None:
        node = self.query_one(Tree).cursor_node
        return node.data if node else None
