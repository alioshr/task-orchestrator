"""Detail view: an entity's section bodies, rendered as Markdown."""

from __future__ import annotations

from textual.app import ComposeResult
from textual.containers import VerticalScroll
from textual.screen import Screen
from textual.widgets import Footer, Header, Markdown, Static


class DetailScreen(Screen):
    BINDINGS = [
        ("escape", "app.pop_screen", "Back"),
        ("q", "app.pop_screen", "Back"),
        ("h", "app.pop_screen", "Back"),
    ]

    def __init__(self, detail: dict, kind: str) -> None:
        super().__init__()
        self._detail = detail
        self._kind = kind

    def compose(self) -> ComposeResult:
        entity = self._detail.get(self._kind, {})
        title = entity.get("title") or entity.get("name") or "(detail)"
        yield Header()
        with VerticalScroll():
            yield Static(title, classes="detail-title")
            for section in self._detail.get("sections", []):
                yield Static(section["title"], classes="section-title")
                yield Markdown(section.get("content", ""))
        yield Footer()
