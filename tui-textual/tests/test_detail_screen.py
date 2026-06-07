from textual.app import App

from orchestrator_tui.screens.detail import DetailScreen

DETAIL = {
    "task": {"id": "t1", "title": "Login", "status": "NEW", "priority": "HIGH"},
    "sections": [
        {"title": "Implementation Plan", "content": "do the thing"},
        {"title": "Verification", "content": "check it"},
    ],
}


class Harness(App):
    def __init__(self, detail: dict, kind: str) -> None:
        super().__init__()
        self._detail = detail
        self._kind = kind

    def on_mount(self) -> None:
        self.push_screen(DetailScreen(self._detail, self._kind))


async def test_detail_screen_renders_entity_title_and_section_titles():
    app = Harness(DETAIL, "task")
    async with app.run_test():
        detail_title = [str(s.render()) for s in app.screen.query(".detail-title")]
        section_titles = [str(s.render()) for s in app.screen.query(".section-title")]
        assert any("Login" in t for t in detail_title)
        assert "Implementation Plan" in section_titles
        assert "Verification" in section_titles
