"""Open text in $EDITOR and return the saved result.

The IO boundary for the edit-card flow (kept thin and injected around in tests,
so no editor is ever spawned under pytest).
"""

from __future__ import annotations

import os
import subprocess
import tempfile


def open_in_editor(initial: str, suffix: str = ".md") -> str:
    editor = os.environ.get("EDITOR", "vi")
    with tempfile.NamedTemporaryFile("w+", suffix=suffix, delete=False) as handle:
        handle.write(initial)
        path = handle.name
    try:
        subprocess.run([*editor.split(), path], check=True)
        with open(path, encoding="utf-8") as fh:
            return fh.read()
    finally:
        os.unlink(path)
