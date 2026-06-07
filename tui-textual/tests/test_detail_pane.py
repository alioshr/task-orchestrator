from textual.app import App, ComposeResult

from orchestrator_tui.detail_pane import DetailPane

DETAIL = {
    "task": {"id": "t1", "title": "Login", "status": "NEW", "priority": "HIGH"},
    "sections": [
        {"title": "Implementation Plan", "content": "do the thing"},
        {"title": "Verification", "content": "check it"},
    ],
}


class Harness(App):
    def compose(self) -> ComposeResult:
        yield DetailPane()

    def on_mount(self) -> None:
        self.query_one(DetailPane).show(DETAIL, "task")


async def test_detail_pane_renders_title_and_section_titles():
    app = Harness()
    async with app.run_test() as pilot:
        await pilot.pause()
        pane = app.query_one(DetailPane)
        title = [str(s.render()) for s in pane.query(".detail-title")]
        section_titles = [str(s.render()) for s in pane.query(".section-title")]
        assert any("Login" in t for t in title)
        assert "Implementation Plan" in section_titles
        assert "Verification" in section_titles


async def test_detail_pane_preserves_section_line_breaks():
    from textual.widgets._markdown import MarkdownBlock

    detail = {
        "task": {"title": "T"},
        "sections": [{"title": "S", "content": "as\nda\nsd"}],
    }

    class H(App):
        def compose(self) -> ComposeResult:
            yield DetailPane()

        def on_mount(self) -> None:
            self.query_one(DetailPane).show(detail, "task")

    app = H()
    async with app.run_test() as pilot:
        await pilot.pause()
        rendered = "\n".join(
            str(b.content) for b in app.query_one(DetailPane).query(MarkdownBlock)
        )
        assert "as\nda\nsd" in rendered


async def test_detail_pane_starts_empty_with_a_placeholder():
    class Empty(App):
        def compose(self) -> ComposeResult:
            yield DetailPane()

    app = Empty()
    async with app.run_test() as pilot:
        await pilot.pause()
        pane = app.query_one(DetailPane)
        placeholder = [str(s.render()) for s in pane.query(".detail-empty")]
        assert placeholder, "empty pane should show a placeholder"
