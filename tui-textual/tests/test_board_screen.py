from textual.app import App
from textual.widgets import Tree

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
