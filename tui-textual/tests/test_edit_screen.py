from textual.app import App
from textual.widgets import Footer, Input, Markdown, Select, TextArea

from orchestrator_tui.screens.edit import EditScreen

TASK_DETAIL = {
    "task": {
        "id": "t1",
        "title": "Login",
        "priority": "HIGH",
        "complexity": 3,
        "summary": "let users log in",
        "description": "full desc",
        "version": 5,
    },
    "sections": [
        {"title": "Plan", "content": "orig plan"},
        {"title": "Verification", "content": "orig verify"},
    ],
}


class Harness(App):
    def __init__(self, detail: dict, kind: str) -> None:
        super().__init__()
        self._detail = detail
        self._kind = kind
        self.result = "UNSET"

    def on_mount(self) -> None:
        self.push_screen(
            EditScreen(self._detail, self._kind),
            lambda r: setattr(self, "result", r),
        )


async def test_edit_screen_prefills_fields_and_sections():
    app = Harness(TASK_DETAIL, "task")
    async with app.run_test() as pilot:
        await pilot.pause()
        screen = app.screen
        assert screen.query_one("#field-title", Input).value == "Login"
        assert screen.query_one("#field-priority", Select).value == "HIGH"
        assert screen.query_one("#field-complexity", Input).value == "3"
        texts = {a.text for a in screen.query(TextArea)}
        assert "orig plan" in texts
        assert "orig verify" in texts


async def test_edit_screen_save_dismisses_with_edited_payload():
    app = Harness(TASK_DETAIL, "task")
    async with app.run_test() as pilot:
        await pilot.pause()
        screen = app.screen
        title = screen.query_one("#field-title", Input)
        title.value = "Renamed"
        plan = next(a for a in screen.query(TextArea) if a.id == "section-0")
        plan.text = "new plan body"
        await pilot.press("ctrl+s")
        await pilot.pause()

        payload = app.result
        assert payload is not None and payload != "UNSET"
        assert payload["version"] == 5
        assert payload["title"] == "Renamed"
        assert payload["priority"] == "HIGH"
        assert payload["complexity"] == 3  # coerced to int
        assert payload["sections"] == {"Plan": "new plan body", "Verification": "orig verify"}


async def test_focused_section_textarea_expands():
    app = Harness(TASK_DETAIL, "task")  # two sections
    async with app.run_test() as pilot:
        await pilot.pause()
        s0 = app.screen.query_one("#section-0", TextArea)
        s1 = app.screen.query_one("#section-1", TextArea)
        s0.focus()
        await pilot.pause()
        assert s0.size.height > s1.size.height, "focused section should grow taller"


async def test_preview_toggle_swaps_sections_to_markdown_and_back():
    app = Harness(TASK_DETAIL, "task")
    async with app.run_test() as pilot:
        await pilot.pause()
        s0 = app.screen.query_one("#section-0", TextArea)
        assert s0.display is True  # starts in edit mode
        await pilot.press("ctrl+r")  # → preview
        await pilot.pause()
        assert s0.display is False
        assert app.screen.query_one("#preview-0", Markdown).display is True
        await pilot.press("ctrl+r")  # → edit
        await pilot.pause()
        assert app.screen.query_one("#section-0", TextArea).display is True


async def test_preview_preserves_section_line_breaks():
    from textual.widgets._markdown import MarkdownBlock

    detail = {"task": {"title": "T", "version": 1}, "sections": [{"title": "S", "content": "as\nda\nsd"}]}
    app = Harness(detail, "task")
    async with app.run_test() as pilot:
        await pilot.pause()
        await pilot.press("ctrl+r")  # render the section as Markdown
        await pilot.pause()
        rendered = "\n".join(str(b.content) for b in app.screen.query(MarkdownBlock))
        assert "as\nda\nsd" in rendered


async def test_preview_renders_the_current_edits():
    app = Harness(TASK_DETAIL, "task")
    async with app.run_test() as pilot:
        await pilot.pause()
        app.screen.query_one("#section-0", TextArea).text = "# Heading\n\nedited body"
        await pilot.press("ctrl+r")
        await pilot.pause()
        assert "Heading" in app.screen.query_one("#preview-0", Markdown).source


async def test_edit_screen_shows_a_footer_of_keys():
    app = Harness(TASK_DETAIL, "task")
    async with app.run_test() as pilot:
        await pilot.pause()
        screen = app.screen
        assert screen.query(Footer), "the edit modal should display a footer of keys"
        descriptions = {ab.binding.description for ab in screen.active_bindings.values()}
        assert "Save" in descriptions
        assert "Cancel" in descriptions


async def test_edit_screen_cancel_dismisses_with_none():
    app = Harness(TASK_DETAIL, "task")
    async with app.run_test() as pilot:
        await pilot.pause()
        await pilot.press("escape")
        await pilot.pause()
        assert app.result is None
