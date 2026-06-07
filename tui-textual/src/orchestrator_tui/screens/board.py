"""Master-detail board: a left Tree of features/tasks, a right pane that re-renders
the highlighted card's sections live as the cursor moves.

Features are top-level nodes, their tasks nested beneath. Single keys quick-move
(a/x/w/N) or revert (b) the node under the cursor, then reload from the daemon.

Every CLI call runs off the event loop in a worker (``asyncio.to_thread``) so the
UI never blocks: cursor-move detail fetches are exclusive (the latest wins, the
rest are cancelled), mutations show a spinner on the tree and raise a toast on
success or failure.
"""

from __future__ import annotations

import asyncio
from typing import Callable

from textual import work
from textual.app import ComposeResult
from textual.containers import Horizontal
from textual.screen import Screen
from textual.widgets import Footer, Header, Tree

from ..client import OrchestratorError
from ..detail_pane import DetailPane
from ..view import feature_label, task_label
from .confirm import ConfirmScreen
from .edit import EditScreen

# Terminal states worth a confirm tap before a single key commits them.
_DESTRUCTIVE = {
    "CLOSED": "Close",
    "WILL_NOT_IMPLEMENT": "Abandon",
}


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

    # ── detail (right pane) ────────────────────────────────────────────────

    def on_tree_node_highlighted(self, event: Tree.NodeHighlighted) -> None:
        self._show_detail(event.node.data)

    def on_tree_node_selected(self, event: Tree.NodeSelected) -> None:
        self._show_detail(event.node.data)

    def _show_detail(self, data: dict | None) -> None:
        if data:
            self._load_detail(data["kind"], data["id"])

    @work(exclusive=True, group="detail")
    async def _load_detail(self, kind: str, entity_id: str) -> None:
        try:
            detail = await self._fetch_detail(kind, entity_id)
        except OrchestratorError as exc:
            self.notify(exc.message, title="detail", severity="error")
            return
        self.query_one(DetailPane).show(detail, kind)

    async def _fetch_detail(self, kind: str, entity_id: str) -> dict:
        fetch = self._client.task_detail if kind == "task" else self._client.feature_detail
        return await asyncio.to_thread(fetch, entity_id)

    # ── mutations ──────────────────────────────────────────────────────────

    def action_quick_move(self, status: str) -> None:
        data = self._cursor_data()
        if not data:
            return
        if status in _DESTRUCTIVE:
            verb = _DESTRUCTIVE[status]
            prompt = f"{verb} this {data['kind']}? (revert with b)"

            def on_confirm(ok: bool | None) -> None:
                if ok:
                    self._move(data, status)

            self.app.push_screen(ConfirmScreen(prompt, title=verb), on_confirm)
        else:
            self._move(data, status)

    def _move(self, data: dict, status: str) -> None:
        self._mutate(
            lambda: self._client.move(data["kind"], data["id"], status, data["version"]),
            f"{data['kind'].capitalize()} → {status}",
        )

    def action_revert(self) -> None:
        data = self._cursor_data()
        if not data:
            return
        self._mutate(
            lambda: self._client.revert(data["kind"], data["id"], data["version"]),
            f"{data['kind'].capitalize()} reverted",
        )

    def action_edit(self) -> None:
        data = self._cursor_data()
        if data:
            self._open_edit(data["kind"], data["id"])

    @work(group="edit")
    async def _open_edit(self, kind: str, entity_id: str) -> None:
        try:
            detail = await self._fetch_detail(kind, entity_id)
        except OrchestratorError as exc:
            self.notify(exc.message, title="edit", severity="error")
            return

        def submit(payload: dict | None) -> None:
            if payload is None:
                return
            edit = self._client.edit_task if kind == "task" else self._client.edit_feature
            self._mutate(lambda: edit(entity_id, payload), f"{kind.capitalize()} saved")

        self.app.push_screen(EditScreen(detail, kind), submit)

    def action_new_feature(self) -> None:
        detail = {"feature": {"priority": "MEDIUM"}, "sections": []}

        def submit(payload: dict | None) -> None:
            if payload is None:
                return
            fields = _fields_only(payload)
            if not str(fields.get("name", "")).strip():
                return
            project_id = self._board["project"]["id"]
            self._mutate(lambda: self._client.create_feature(project_id, fields), "Feature created")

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
            self._mutate(lambda: self._client.create_task(feature_id, fields), "Task created")

        self.app.push_screen(EditScreen(detail, "task"), submit)

    @work(group="mutate")
    async def _mutate(self, action: Callable[[], object], success: str) -> None:
        """Run a mutating CLI call off-thread, reload the board, toast the result."""
        tree = self.query_one(Tree)
        tree.loading = True
        try:
            await asyncio.to_thread(action)
            self._board = await asyncio.to_thread(self._client.board, self._board["project"]["id"])
        except OrchestratorError as exc:
            self.notify(exc.message, title="orchestrator", severity="error")
            return
        finally:
            tree.loading = False
        tree.clear()
        self._populate(tree)
        self.notify(success)

    def _cursor_data(self) -> dict | None:
        node = self.query_one(Tree).cursor_node
        return node.data if node else None
