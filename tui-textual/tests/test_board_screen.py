from textual.app import App
from textual.coordinate import Coordinate
from textual.widgets import DataTable, Tree

from orchestrator_tui.detail_pane import DetailPane
from orchestrator_tui.screens.board import BoardScreen

BOARD = {
    "project": {"id": "p", "name": "Proj"},
    "features": [
        {
            "id": "f1",
            "name": "Auth",
            "status": "ACTIVE",
            "priority": "HIGH",
            "tasks": [
                {"id": "t1", "title": "Login", "status": "NEW", "priority": "HIGH"},
                {"id": "t2", "title": "Logout", "status": "CLOSED", "priority": "LOW"},
            ],
        },
        {"id": "f2", "name": "Billing", "status": "NEW", "priority": "LOW", "tasks": []},
    ],
}


class StubClient:
    def task_detail(self, task_id):
        return {
            "task": {"id": task_id, "title": f"task-{task_id}"},
            "sections": [{"title": f"SEC-{task_id}", "content": "x"}],
        }

    def feature_detail(self, feature_id):
        return {
            "feature": {"id": feature_id, "name": f"feat-{feature_id}"},
            "sections": [{"title": f"FSEC-{feature_id}", "content": "x"}],
        }


class Harness(App):
    def __init__(self, board: dict) -> None:
        super().__init__()
        self._board = board

    def on_mount(self) -> None:
        self.push_screen(BoardScreen(self._board, StubClient()))


async def test_board_screen_renders_features_and_their_tasks():
    app = Harness(BOARD)
    async with app.run_test():
        tree = app.screen.query_one(Tree)
        feature_labels = [str(n.label) for n in tree.root.children]
        assert any("Auth" in f for f in feature_labels)
        assert any("Billing" in f for f in feature_labels)

        task_labels = [str(t.label) for n in tree.root.children for t in n.children]
        assert any("Login" in t for t in task_labels)
        assert any("Logout" in t for t in task_labels)


async def test_highlighting_a_node_updates_the_detail_pane():
    app = Harness(BOARD)
    async with app.run_test() as pilot:
        await pilot.pause()
        tree = app.screen.query_one(Tree)
        await pilot.press("down")
        await pilot.press("down")
        await app.workers.wait_for_complete()
        await pilot.pause()
        node = tree.cursor_node
        assert node is not None and node.data["kind"] == "task"
        pane = app.screen.query_one(DetailPane)
        section_titles = [str(s.render()) for s in pane.query(".section-title")]
        assert f"SEC-{node.data['id']}" in section_titles


async def test_card_choices_flattens_features_and_tasks():
    app = Harness(BOARD)
    async with app.run_test():
        choices = app.screen.card_choices()
        labels = [c["label"] for c in choices]
        ids = {c["id"] for c in choices}
        assert "Auth" in labels  # a feature, by name
        assert any("Login" in label for label in labels)  # a task, with its feature
        assert {"f1", "f2", "t1", "t2"} <= ids


async def test_focus_card_moves_cursor_and_updates_pane():
    app = Harness(BOARD)
    async with app.run_test() as pilot:
        assert app.screen.focus_card("t2") is True
        await app.workers.wait_for_complete()
        await pilot.pause()
        tree = app.screen.query_one(Tree)
        assert tree.cursor_node.data["id"] == "t2"
        pane = app.screen.query_one(DetailPane)
        section_titles = [str(s.render()) for s in pane.query(".section-title")]
        assert "SEC-t2" in section_titles


async def test_focus_card_returns_false_for_unknown_id():
    app = Harness(BOARD)
    async with app.run_test():
        assert app.screen.focus_card("nope") is False


async def test_toggle_view_shows_a_data_table_of_tasks():
    app = Harness(BOARD)
    async with app.run_test() as pilot:
        await pilot.press("t")  # toggle Tree → DataTable
        await pilot.pause()
        tree = app.screen.query_one(Tree)
        table = app.screen.query_one(DataTable)
        assert table.display is True and tree.display is False
        assert table.row_count == 2  # t1, t2 (f2 has no tasks)
        labels = [str(c.label) for c in table.columns.values()]
        assert "Status" in labels and "Priority" in labels


async def test_toggle_view_returns_to_the_tree():
    app = Harness(BOARD)
    async with app.run_test() as pilot:
        await pilot.press("t")
        await pilot.press("t")  # back to tree
        await pilot.pause()
        assert app.screen.query_one(Tree).display is True
        assert app.screen.query_one(DataTable).display is False


async def test_table_row_highlight_drives_the_detail_pane():
    app = Harness(BOARD)
    async with app.run_test() as pilot:
        await pilot.press("t")
        await app.workers.wait_for_complete()
        await pilot.pause()
        pane = app.screen.query_one(DetailPane)

        def sections():
            return [str(s.render()) for s in pane.query(".section-title")]

        assert "SEC-t1" in sections()  # row 0 = t1
        await pilot.press("down")
        await app.workers.wait_for_complete()
        await pilot.pause()
        assert "SEC-t2" in sections()  # row 1 = t2


async def test_sort_reorders_table_rows():
    app = Harness(BOARD)
    async with app.run_test() as pilot:
        await pilot.press("t")
        await pilot.pause()
        table = app.screen.query_one(DataTable)

        def top_key():
            return table.coordinate_to_cell_key(Coordinate(0, 0)).row_key.value

        assert top_key() == "t1"  # insertion order
        await pilot.press("s")  # sort by status asc: CLOSED(t2) < NEW(t1)
        await pilot.pause()
        assert top_key() == "t2"


async def test_card_commands_search_finds_and_jumps_to_a_card():
    from orchestrator_tui.screens.commands import CardCommands

    app = Harness(BOARD)
    async with app.run_test() as pilot:
        provider = CardCommands(app.screen)
        await provider.startup()
        hits = [hit async for hit in provider.search("logout")]
        assert hits, "expected a fuzzy hit for 'logout'"
        hits[0].command()  # run the top hit
        await app.workers.wait_for_complete()
        await pilot.pause()
        assert app.screen.query_one(Tree).cursor_node.data["id"] == "t2"
