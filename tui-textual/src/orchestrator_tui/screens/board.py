"""Read-only board + quick mutations.

Features are top-level nodes, their tasks nested beneath. Selecting a node opens
its detail (sections). Single keys quick-move (a/x/w/N) or revert (b) the node
under the cursor, then reload from the daemon.
"""

from __future__ import annotations

from textual.app import ComposeResult
from textual.screen import Screen
from textual.widgets import Footer, Header, Tree

from ..card import build_card, parse_card
from ..view import feature_label, task_label
from .detail import DetailScreen


class BoardScreen(Screen):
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
        tree: Tree = Tree(self._board.get("project", {}).get("name", "Board"))
        tree.border_title = self._board.get("project", {}).get("name", "Board")
        tree.show_root = False
        self._populate(tree)
        yield Header()
        yield tree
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

    def on_tree_node_selected(self, event: Tree.NodeSelected) -> None:
        data = event.node.data
        if not data:
            return
        if data["kind"] == "task":
            detail = self._client.task_detail(data["id"])
        else:
            detail = self._client.feature_detail(data["id"])
        self.app.push_screen(DetailScreen(detail, data["kind"]))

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
        entity = detail[kind]

        card = build_card(entity, detail.get("sections", []), kind)
        edited = self.app.edit_text(card)
        if edited is None:
            return
        parsed = parse_card(edited)

        payload = {"version": entity["version"], **parsed["fields"], "sections": parsed["sections"]}
        if kind == "task":
            self._client.edit_task(data["id"], payload)
        else:
            self._client.edit_feature(data["id"], payload)
        self._reload()

    def action_new_feature(self) -> None:
        edited = self.app.edit_text(build_card({"priority": "MEDIUM"}, [], "feature"))
        if edited is None:
            return
        fields = parse_card(edited)["fields"]
        if not str(fields.get("name", "")).strip():
            return
        self._client.create_feature(self._board["project"]["id"], fields)
        self._reload()

    def action_new_task(self) -> None:
        data = self._cursor_data()
        if not data:
            return
        feature_id = data["id"] if data["kind"] == "feature" else data.get("feature_id")
        if not feature_id:
            return
        edited = self.app.edit_text(build_card({"priority": "MEDIUM", "complexity": 1}, [], "task"))
        if edited is None:
            return
        fields = parse_card(edited)["fields"]
        if not str(fields.get("title", "")).strip():
            return
        self._client.create_task(feature_id, fields)
        self._reload()

    def _cursor_data(self) -> dict | None:
        node = self.query_one(Tree).cursor_node
        return node.data if node else None
