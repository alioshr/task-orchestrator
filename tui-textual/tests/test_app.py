from textual.widgets import ListItem, ListView

from orchestrator_tui.app import OrchestratorTUI
from orchestrator_tui.screens.board import BoardScreen
from orchestrator_tui.screens.picker import PickerScreen

BOARD = {"project": {"id": "p", "name": "Proj"}, "features": []}


class StubClient:
    def __init__(self, projects):
        self._projects = projects
        self.boarded: list[str] = []

    def list_projects(self):
        return self._projects

    def board(self, project_id: str):
        self.boarded.append(project_id)
        return BOARD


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
