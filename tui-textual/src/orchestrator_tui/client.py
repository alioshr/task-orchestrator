"""The seam between the Textual TUI and the orchestrator daemon.

The TUI never opens SQLite or speaks HTTP. It shells out to the `orchestrator`
CLI binary, which is the blessed, language-agnostic contract: structured data on
stdout as JSON, human messages on stderr, exit codes for failures. This keeps the
TUI pure presentation — swappable, testable, and ignorant of the daemon.

The subprocess runner is injectable so tests drive the client with canned output
and never spawn a real process.
"""

from __future__ import annotations

import json
import subprocess
from typing import Any, Callable, Optional

Runner = Callable[..., subprocess.CompletedProcess]


class OrchestratorError(Exception):
    """A non-zero exit from the CLI, carrying its stderr message + exit code."""

    def __init__(self, message: str, *, exit_code: Optional[int] = None) -> None:
        super().__init__(message)
        self.message = message
        self.exit_code = exit_code


def _default_runner(binary: str) -> Runner:
    def run(args: list[str], input: Optional[str] = None) -> subprocess.CompletedProcess:
        return subprocess.run([binary, *args], capture_output=True, text=True, input=input)

    return run


class OrchestratorClient:
    def __init__(self, runner: Optional[Runner] = None, binary: str = "orchestrator") -> None:
        self._run: Runner = runner or _default_runner(binary)

    def _invoke(self, args: list[str], input: Optional[str] = None) -> Any:
        result = self._run(args, input)
        if result.returncode != 0:
            message = (result.stderr or "").strip() or f"orchestrator exited {result.returncode}"
            raise OrchestratorError(message, exit_code=result.returncode)
        stdout = (result.stdout or "").strip()
        return json.loads(stdout) if stdout else None

    def list_projects(self) -> list[dict]:
        return self._invoke(["project", "list"])["projects"]

    def board(self, project_id: str) -> dict:
        return self._invoke(["board", project_id])

    def task_detail(self, task_id: str) -> dict:
        return self._invoke(["task", "show", task_id])

    def feature_detail(self, feature_id: str) -> dict:
        return self._invoke(["feature", "show", feature_id])

    def move(self, kind: str, entity_id: str, status: str, version: int):
        return self._invoke([kind, "move", entity_id, status, "--version", str(version)])

    def revert(self, kind: str, entity_id: str, version: int):
        return self._invoke([kind, "revert", entity_id, "--version", str(version)])

    def edit_task(self, task_id: str, payload: dict):
        return self._invoke(["task", "edit", task_id], input=json.dumps(payload))

    def edit_feature(self, feature_id: str, payload: dict):
        return self._invoke(["feature", "edit", feature_id], input=json.dumps(payload))

    def create_feature(self, project_id: str, payload: dict):
        return self._invoke(["feature", "create", project_id], input=json.dumps(payload))

    def create_task(self, feature_id: str, payload: dict):
        return self._invoke(["task", "create", feature_id], input=json.dumps(payload))
