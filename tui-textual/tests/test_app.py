from textual.widgets import ListItem, ListView

from orchestrator_tui.app import OrchestratorTUI
from orchestrator_tui.screens.board import BoardScreen
from orchestrator_tui.screens.detail import DetailScreen
from orchestrator_tui.screens.picker import PickerScreen

BOARD = {
    "project": {"id": "p", "name": "Proj"},
    "features": [
        {
            "id": "f1",
            "name": "Auth",
            "status": "ACTIVE",
            "priority": "HIGH",
            "tasks": [{"id": "t1", "title": "Login", "status": "NEW", "priority": "HIGH"}],
        }
    ],
}


class StubClient:
    def __init__(self, projects):
        self._projects = projects
        self.boarded: list[str] = []
        self.detailed: list[tuple[str, str]] = []

    def list_projects(self):
        return self._projects

    def board(self, project_id: str):
        self.boarded.append(project_id)
        return BOARD

    def task_detail(self, task_id: str):
        self.detailed.append(("task", task_id))
        return {"task": {"id": task_id, "title": "Login"}, "sections": []}

    def feature_detail(self, feature_id: str):
        self.detailed.append(("feature", feature_id))
        return {"feature": {"id": feature_id, "name": "Auth"}, "sections": []}


async def test_app_opens_board_directly_when_project_id_given():
    client = StubClient([])
    app = OrchestratorTUI(client=client, project_id="p")
    async with app.run_test():
        assert isinstance(app.screen, BoardScreen)
        assert client.boarded == ["p"]
        assert app.theme == "kanagawa-lotus"


async def test_picker_lists_projects_and_opens_selected_board():
    client = StubClient([{"id": "p", "name": "Proj"}, {"id": "q", "name": "Other"}])
    app = OrchestratorTUI(client=client)
    async with app.run_test() as pilot:
        assert isinstance(app.screen, PickerScreen)
        assert len(app.screen.query(ListItem)) == 2

        app.screen.query_one(ListView).index = 1  # highlight "Other"
        await pilot.press("enter")
        await pilot.pause()

        assert isinstance(app.screen, BoardScreen)
        assert client.boarded == ["q"]


async def test_selecting_a_task_on_the_board_opens_its_detail():
    client = StubClient([])
    app = OrchestratorTUI(client=client, project_id="p")
    async with app.run_test() as pilot:
        assert isinstance(app.screen, BoardScreen)
        await pilot.press("down")  # land cursor on the feature (line 0)
        await pilot.press("down")  # move to its task leaf (line 1)
        await pilot.press("enter")  # select the task
        await pilot.pause()
        assert isinstance(app.screen, DetailScreen)
        assert ("task", "t1") in client.detailed
