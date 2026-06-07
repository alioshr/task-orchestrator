"""In-app edit form — the modal that replaces the $EDITOR suspend.

Given an entity's detail (fields + section bodies), it renders a real Textual
form: scalar fields (Input/Select) stacked up top, and each section body in its
own tab (a tall TextArea with a `ctrl+r` Markdown preview). Saving (`ctrl+s`)
dismisses with a payload shaped like the old card flow
(`{version, ...fields, sections: {title: body}}`); cancelling (`esc`) → None.
"""

from __future__ import annotations

from typing import Any

from textual.app import ComposeResult
from textual.containers import Vertical, VerticalScroll
from textual.screen import ModalScreen
from textual.widgets import (
    Footer,
    Input,
    Label,
    Markdown,
    Select,
    Static,
    TabbedContent,
    TabPane,
    TextArea,
)

from ..markdown import make_parser

PRIORITIES = ["HIGH", "MEDIUM", "LOW"]

# (key, widget) in form order. Status is intentionally absent — it moves via the
# board's quick-move keys, mirroring the card contract.
_TASK_FIELDS = [
    ("title", "input"),
    ("priority", "select"),
    ("complexity", "input"),
    ("summary", "input"),
    ("description", "textarea"),
]
_FEATURE_FIELDS = [
    ("name", "input"),
    ("priority", "select"),
    ("summary", "input"),
    ("description", "textarea"),
]


def _coerce_int(value: str) -> Any:
    value = (value or "").strip()
    if not value:
        return value
    try:
        return int(value)
    except ValueError:
        return value


class EditScreen(ModalScreen):
    BINDINGS = [
        ("ctrl+s", "save", "Save"),
        ("ctrl+r", "toggle_preview", "Preview"),
        ("escape", "cancel", "Cancel"),
    ]

    CSS = """
    EditScreen { align: center middle; }
    EditScreen #dialog {
        width: 80%;
        max-width: 100;
        height: 85%;
        border: round $primary;
        border-title-color: $primary;
        background: $surface;
        padding: 1 2;
    }
    EditScreen .dialog-title { text-style: bold; color: $primary; margin-bottom: 1; }
    EditScreen Label { color: $secondary; margin-top: 1; }
    /* Scalar fields up top — capped so the section tabs always get room. */
    EditScreen #fields { height: auto; max-height: 55%; }
    EditScreen #fields TextArea { height: 6; }
    EditScreen #fields TextArea:focus { height: 18; }
    /* Section tabs fill the rest of the dialog; the editor fills its tab. */
    EditScreen #bodies { height: 1fr; margin-top: 1; }
    EditScreen TabPane TextArea, EditScreen TabPane TextArea:focus { height: 1fr; }
    EditScreen .section-preview {
        height: 1fr;
        background: $boost;
        border: round $primary-darken-1;
        padding: 0 1;
    }
    """

    def __init__(self, detail: dict, kind: str) -> None:
        super().__init__()
        self._kind = kind
        self._entity = detail.get(kind, {})
        self._sections = detail.get("sections", [])
        self._fields = _TASK_FIELDS if kind == "task" else _FEATURE_FIELDS
        self._preview = False

    def compose(self) -> ComposeResult:
        name = self._entity.get("title") or self._entity.get("name") or "new"
        with Vertical(id="dialog") as dialog:
            dialog.border_title = f"Edit {self._kind}"
            yield Static(name, classes="dialog-title")
            with VerticalScroll(id="fields"):
                for key, widget in self._fields:
                    yield Label(key)
                    raw = self._entity.get(key)
                    value = "" if raw is None else str(raw)
                    if widget == "select":
                        yield Select(
                            [(p, p) for p in PRIORITIES],
                            value=value if value in PRIORITIES else "MEDIUM",
                            allow_blank=False,
                            id=f"field-{key}",
                        )
                    elif widget == "textarea":
                        yield TextArea(value, id=f"field-{key}")
                    else:
                        yield Input(value, id=f"field-{key}")
            if self._sections:
                with TabbedContent(id="bodies"):
                    for i, section in enumerate(self._sections):
                        with TabPane(section["title"], id=f"tab-{i}"):
                            yield TextArea(section.get("content", ""), id=f"section-{i}")
                            preview = Markdown(
                                section.get("content", ""),
                                id=f"preview-{i}",
                                classes="section-preview",
                                parser_factory=make_parser,
                            )
                            preview.display = False
                            yield preview
        yield Footer()

    def _field_value(self, key: str, widget: str) -> Any:
        node = self.query_one(f"#field-{key}")
        raw = node.text if widget == "textarea" else node.value
        return _coerce_int(raw) if key == "complexity" else raw

    def action_save(self) -> None:
        payload: dict = {"version": self._entity.get("version")}
        for key, widget in self._fields:
            payload[key] = self._field_value(key, widget)
        payload["sections"] = {
            section["title"]: self.query_one(f"#section-{i}", TextArea).text
            for i, section in enumerate(self._sections)
        }
        self.dismiss(payload)

    def action_cancel(self) -> None:
        self.dismiss(None)

    def action_toggle_preview(self) -> None:
        """Flip section bodies between editable TextAreas and rendered Markdown."""
        self._preview = not self._preview
        for i in range(len(self._sections)):
            area = self.query_one(f"#section-{i}", TextArea)
            preview = self.query_one(f"#preview-{i}", Markdown)
            if self._preview:
                preview.update(area.text)  # render whatever is in the box right now
            area.display = not self._preview
            preview.display = self._preview
        if not self._preview and self._sections:
            self.query_one("#section-0", TextArea).focus()
