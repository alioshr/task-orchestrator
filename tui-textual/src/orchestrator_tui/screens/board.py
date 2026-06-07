"""Master-detail board: a left Tree of features/tasks, a right pane that re-renders
the highlighted card's sections live as the cursor moves.

Features are top-level nodes, their tasks nested beneath. Single keys quick-move
(a/x/w/N) or revert (b) the node under the cursor, then reload from the daemon.

Every CLI call runs off the event loop in a worker (``asyncio.to_thread``) so the
UI never blocks: cursor-move detail fetches are exclusive (the latest wins, the
rest are cancelled), mutations show a spinner and raise a toast on success or
failure. `t` toggles the left pane between the Tree and a sortable DataTable of
tasks; both drive the same detail pane and the same mutation keys.
"""

from __future__ import annotations

import asyncio
from typing import Callable

from textual import work
from textual.app import ComposeResult
from textual.containers import Horizontal
from textual.coordinate import Coordinate
from textual.screen import Screen
from textual.widget import Widget
from textual.widgets import DataTable, Footer, Header, Tree

from ..client import OrchestratorError
from ..detail_pane import DetailPane
from ..view import feature_label, task_label
from .commands import CardCommands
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
    COMMANDS = {CardCommands}

    CSS = """
    BoardScreen Horizontal { height: 1fr; }
    BoardScreen Tree, BoardScreen DataTable { width: 2fr; }
    BoardScreen DataTable {
        border: round $primary;
        border-title-color: $primary;
        background: $surface;
        margin: 1 1;
    }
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
        ("t", "toggle_view", "Tree/Table"),
        ("s", "sort", "Sort"),
    ]

    _SORT_CYCLE = ["status", "priority", "complexity", "task"]

    def __init__(self, board: dict, client) -> None:
        super().__init__()
        self._board = board
        self._client = client
        self._row_data: dict[str, dict] = {}
        self._sort_index = -1

    def compose(self) -> ComposeResult:
        name = self._board.get("project", {}).get("name", "Board")
        tree: Tree = Tree(name)
        tree.border_title = name
        tree.show_root = False
        self._populate(tree)
        table: DataTable = DataTable(cursor_type="row")
        table.border_title = "Tasks"
        table.display = False  # Tree is the default view
        pane = DetailPane()
        pane.border_title = "Detail"
        yield Header()
        with Horizontal():
            yield tree
            yield table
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

    def action_refresh(self) -> None:
        self._mutate(lambda: None, "Board refreshed")

    @work(group="mutate")
    async def _mutate(self, action: Callable[[], object], success: str) -> None:
        """Run a mutating CLI call off-thread, reload the board, toast the result."""
        left = self._left_widget()
        left.loading = True
        try:
            await asyncio.to_thread(action)
            self._board = await asyncio.to_thread(self._client.board, self._board["project"]["id"])
        except OrchestratorError as exc:
            self.notify(exc.message, title="orchestrator", severity="error")
            return
        finally:
            left.loading = False
        self._reload_views()
        self.notify(success)

    def _reload_views(self) -> None:
        tree = self.query_one(Tree)
        tree.clear()
        self._populate(tree)
        table = self.query_one(DataTable)
        if table.display:
            self._populate_table(table)

    def _cursor_data(self) -> dict | None:
        table = self.query_one(DataTable)
        if table.display:
            if table.row_count == 0:
                return None
            key = table.coordinate_to_cell_key(table.cursor_coordinate).row_key
            return self._row_data.get(key.value)
        node = self.query_one(Tree).cursor_node
        return node.data if node else None

    # ── table view ─────────────────────────────────────────────────────────

    def _left_widget(self) -> Widget:
        table = self.query_one(DataTable)
        return table if table.display else self.query_one(Tree)

    def _populate_table(self, table: DataTable) -> None:
        table.clear(columns=True)
        table.add_column("Feature", key="feature")
        table.add_column("Task", key="task")
        table.add_column("Status", key="status")
        table.add_column("Priority", key="priority")
        table.add_column("Cx", key="complexity")
        self._row_data = {}
        for feature in self._board.get("features", []):
            for task in feature.get("tasks", []):
                table.add_row(
                    feature["name"],
                    task["title"],
                    task.get("status", ""),
                    task.get("priority", ""),
                    str(task.get("complexity", "")),
                    key=task["id"],
                )
                self._row_data[task["id"]] = {
                    "kind": "task",
                    "id": task["id"],
                    "version": task.get("version"),
                    "feature_id": feature["id"],
                }

    def action_toggle_view(self) -> None:
        table = self.query_one(DataTable)
        tree = self.query_one(Tree)
        show_table = not table.display
        if show_table:
            self._populate_table(table)
        table.display = show_table
        tree.display = not show_table
        (table if show_table else tree).focus()
        self._show_detail(self._cursor_data())

    def action_sort(self) -> None:
        table = self.query_one(DataTable)
        if not table.display or table.row_count == 0:
            return
        self._sort_index = (self._sort_index + 1) % len(self._SORT_CYCLE)
        column = self._SORT_CYCLE[self._sort_index]
        table.sort(column)
        self.notify(f"Sorted by {column}")

    def on_data_table_row_highlighted(self, event: DataTable.RowHighlighted) -> None:
        self._show_detail(self._row_data.get(event.row_key.value))

    # ── card search (command palette) ──────────────────────────────────────

    def card_choices(self) -> list[dict]:
        """Flat, searchable index of every feature and task on the board."""
        choices: list[dict] = []
        for feature in self._board.get("features", []):
            choices.append({"kind": "feature", "id": feature["id"], "label": feature["name"]})
            for task in feature.get("tasks", []):
                label = f"{feature['name']} › {task['title']}"
                choices.append({"kind": "task", "id": task["id"], "label": label})
        return choices

    def focus_card(self, entity_id: str) -> bool:
        """Move the tree cursor to the node with this id (drives the detail pane)."""
        tree = self.query_one(Tree)
        for node in tree.root.children:
            if node.data and node.data.get("id") == entity_id:
                tree.move_cursor(node)
                return True
            for leaf in node.children:
                if leaf.data and leaf.data.get("id") == entity_id:
                    tree.move_cursor(leaf)
                    return True
        return False
