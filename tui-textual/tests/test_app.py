from textual.widgets import ListItem, ListView

from orchestrator_tui.app import OrchestratorTUI
from orchestrator_tui.detail_pane import DetailPane
from orchestrator_tui.screens.board import BoardScreen
from orchestrator_tui.screens.picker import PickerScreen

BOARD = {
    "project": {"id": "p", "name": "Proj"},
    "features": [
        {
            "id": "f1",
            "name": "Auth",
            "status": "ACTIVE",
            "priority": "HIGH",
            "version": 2,
            "tasks": [
                {"id": "t1", "title": "Login", "status": "NEW", "priority": "HIGH", "version": 1}
            ],
        }
    ],
}


class StubClient:
    def __init__(self, projects):
        self._projects = projects
        self.boarded: list[str] = []
        self.detailed: list[tuple[str, str]] = []
        self.moved: list[tuple[str, str, str, int]] = []
        self.reverted: list[tuple[str, str, int]] = []
        self.edited: list[tuple[str, str, dict]] = []
        self.created_features: list[tuple[str, dict]] = []
        self.created_tasks: list[tuple[str, dict]] = []

    def list_projects(self):
        return self._projects

    def board(self, project_id: str):
        self.boarded.append(project_id)
        return BOARD

    def task_detail(self, task_id: str):
        self.detailed.append(("task", task_id))
        return {
            "task": {
                "id": task_id,
                "title": "Login",
                "priority": "HIGH",
                "complexity": 3,
                "summary": "s",
                "description": "d",
                "version": 5,
            },
            "sections": [{"title": "Plan", "content": "orig", "ordinal": 0}],
        }

    def feature_detail(self, feature_id: str):
        self.detailed.append(("feature", feature_id))
        return {"feature": {"id": feature_id, "name": "Auth"}, "sections": []}

    def edit_task(self, task_id: str, payload: dict):
        self.edited.append(("task", task_id, payload))
        return {}

    def edit_feature(self, feature_id: str, payload: dict):
        self.edited.append(("feature", feature_id, payload))
        return {}

    def create_feature(self, project_id: str, payload: dict):
        self.created_features.append((project_id, payload))
        return {"id": "f-new"}

    def create_task(self, feature_id: str, payload: dict):
        self.created_tasks.append((feature_id, payload))
        return {"id": "t-new"}

    def move(self, kind: str, entity_id: str, status: str, version: int):
        self.moved.append((kind, entity_id, status, version))
        return {}

    def revert(self, kind: str, entity_id: str, version: int):
        self.reverted.append((kind, entity_id, version))
        return {}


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


async def test_highlighting_a_task_shows_its_detail_in_the_pane():
    client = StubClient([])
    app = OrchestratorTUI(client=client, project_id="p")
    async with app.run_test() as pilot:
        assert isinstance(app.screen, BoardScreen)
        await pilot.press("down")  # land cursor on the feature (line 0)
        await pilot.press("down")  # move to its task leaf (line 1)
        await pilot.pause()
        # master-detail: no screen push — the detail renders in place
        assert isinstance(app.screen, BoardScreen)
        assert ("task", "t1") in client.detailed
        pane = app.screen.query_one(DetailPane)
        section_titles = [str(s.render()) for s in pane.query(".section-title")]
        assert "Plan" in section_titles


async def test_quick_move_sends_move_with_version_and_reloads_board():
    client = StubClient([])
    app = OrchestratorTUI(client=client, project_id="p")
    async with app.run_test() as pilot:
        await pilot.press("down")  # cursor onto the feature
        await pilot.press("down")  # onto its task
        await pilot.press("a")  # quick-move → ACTIVE
        await pilot.pause()
        assert client.moved == [("task", "t1", "ACTIVE", 1)]
        # the board was re-fetched after the mutation (initial + reload)
        assert client.boarded == ["p", "p"]


async def test_edit_task_builds_card_opens_editor_and_submits_payload():
    client = StubClient([])
    captured: dict = {}

    def edit_text(initial: str) -> str:
        captured["card"] = initial
        return (
            "title: Renamed\npriority: HIGH\ncomplexity: 3\nsummary: s\ndescription: d\n"
            "---\n## Plan\n\nnew body\n"
        )

    app = OrchestratorTUI(client=client, project_id="p", edit_text=edit_text)
    async with app.run_test() as pilot:
        await pilot.press("down")  # feature
        await pilot.press("down")  # task
        await pilot.press("e")  # edit
        await pilot.pause()

        # the editor was handed a card built from the (freshly fetched) detail
        assert "title: Login" in captured["card"]
        assert "## Plan" in captured["card"]
        # the parsed card was submitted with the detail's version + sections
        assert len(client.edited) == 1
        kind, entity_id, payload = client.edited[0]
        assert (kind, entity_id) == ("task", "t1")
        assert payload["title"] == "Renamed"
        assert payload["sections"] == {"Plan": "new body"}
        assert payload["version"] == 5
        assert client.boarded == ["p", "p"]  # reloaded after the edit


async def test_new_feature_creates_via_editor_and_reloads():
    client = StubClient([])
    app = OrchestratorTUI(
        client=client,
        project_id="p",
        edit_text=lambda _: "name: Billing\npriority: LOW\nsummary: pay\ndescription: \n",
    )
    async with app.run_test() as pilot:
        await pilot.press("n")
        await pilot.pause()
        assert len(client.created_features) == 1
        project_id, fields = client.created_features[0]
        assert project_id == "p"
        assert fields["name"] == "Billing"
        assert client.boarded == ["p", "p"]  # reloaded


async def test_new_feature_cancelled_when_name_blank():
    client = StubClient([])
    app = OrchestratorTUI(
        client=client,
        project_id="p",
        edit_text=lambda _: "name: \npriority: MEDIUM\nsummary: \ndescription: \n",
    )
    async with app.run_test() as pilot:
        await pilot.press("n")
        await pilot.pause()
        assert client.created_features == []


async def test_new_task_creates_under_the_cursor_feature():
    client = StubClient([])
    app = OrchestratorTUI(
        client=client,
        project_id="p",
        edit_text=lambda _: "title: Invoice\npriority: MEDIUM\ncomplexity: 2\nsummary: inv\ndescription: \n",
    )
    async with app.run_test() as pilot:
        await pilot.press("down")  # feature
        await pilot.press("down")  # its task t1 (owned by feature f1)
        await pilot.press("plus")  # new task under f1
        await pilot.pause()
        assert len(client.created_tasks) == 1
        feature_id, fields = client.created_tasks[0]
        assert feature_id == "f1"
        assert fields["title"] == "Invoice"
        assert fields["complexity"] == 2


async def test_revert_sends_revert_with_version():
    client = StubClient([])
    app = OrchestratorTUI(client=client, project_id="p")
    async with app.run_test() as pilot:
        await pilot.press("down")  # feature
        await pilot.press("b")  # revert the feature one step
        await pilot.pause()
        assert client.reverted == [("feature", "f1", 2)]
