"""The live right-hand pane of the master-detail board.

This widget stays mounted and re-renders in place as the board cursor moves —
`show(detail, kind)` swaps its contents; with no detail it shows a placeholder.
"""

from __future__ import annotations

from typing import Optional

from textual.app import ComposeResult
from textual.containers import VerticalScroll
from textual.reactive import reactive
from textual.widgets import Markdown, Static

from .markdown import make_parser


class DetailPane(VerticalScroll):
    detail: reactive[Optional[dict]] = reactive(None, recompose=True)

    def __init__(self) -> None:
        super().__init__()
        self._kind = "task"

    def show(self, detail: dict, kind: str) -> None:
        self._kind = kind
        self.detail = detail

    def compose(self) -> ComposeResult:
        if not self.detail:
            yield Static("Select a card to see its sections", classes="detail-empty")
            return
        entity = self.detail.get(self._kind, {})
        title = entity.get("title") or entity.get("name") or "(detail)"
        yield Static(title, classes="detail-title")
        for section in self.detail.get("sections", []):
            yield Static(section["title"], classes="section-title")
            yield Markdown(section.get("content", ""), parser_factory=make_parser)
