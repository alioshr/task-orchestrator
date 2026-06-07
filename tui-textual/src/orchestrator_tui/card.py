"""The $EDITOR card: serialize an entity's fields + section bodies to an editable
blob, and parse it back. The TUI owns this format; the parsed result is handed to
`orchestrator task|feature edit` as a structured payload.

Mirrors the TS card-yaml: scalar `key: value` front-matter, then a `---` line,
then `## <title>` section blocks. Heading text maps to a section by title.
"""

from __future__ import annotations

import re

_TASK_FIELDS = ("title", "priority", "complexity", "summary", "description")
_FEATURE_FIELDS = ("name", "priority", "summary", "description")


def build_card(entity: dict, sections: list[dict], kind: str) -> str:
    keys = _TASK_FIELDS if kind == "task" else _FEATURE_FIELDS
    lines = [f"{k}: {entity.get(k, '') if entity.get(k) is not None else ''}" for k in keys]
    card = "\n".join(lines) + "\n"
    if sections:
        body = "\n".join(f"## {s['title']}\n\n{s.get('content', '')}\n" for s in sections)
        card += "---\n" + body
    return card


def parse_card(text: str) -> dict:
    lines = text.split("\n")
    sep = next((i for i, line in enumerate(lines) if line.strip() == "---"), None)
    front = lines if sep is None else lines[:sep]

    fields: dict = {}
    for line in front:
        stripped = line.strip()
        if not stripped or stripped.startswith("#") or ":" not in line:
            continue
        key, _, value = line.partition(":")
        key, value = key.strip(), value.strip()
        if not key:
            continue
        if key == "complexity":
            if value:
                try:
                    fields[key] = int(value)
                except ValueError:
                    fields[key] = value
            continue
        fields[key] = value

    sections: dict = {}
    if sep is not None:
        title: str | None = None
        buffer: list[str] = []

        def flush() -> None:
            if title is not None:
                sections[title] = "\n".join(buffer).strip()

        for line in lines[sep + 1 :]:
            heading = re.match(r"^##\s+(.+?)\s*$", line)
            if heading:
                flush()
                title = heading.group(1)
                buffer = []
            elif title is not None:
                buffer.append(line)
        flush()

    return {"fields": fields, "sections": sections}
