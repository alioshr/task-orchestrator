"""orchestrator-tui — a Textual frontend for task-orchestrator.

Pure presentation over the `orchestrator` CLI: it shells out for data and never
touches the daemon or SQLite directly.
"""

from __future__ import annotations

import argparse

from .app import OrchestratorTUI
from .client import OrchestratorClient


def main() -> None:
    parser = argparse.ArgumentParser(prog="orchestrator-tui", description=__doc__)
    parser.add_argument("--project", help="open straight onto this project's board")
    parser.add_argument(
        "--binary", default="orchestrator", help="path to the orchestrator CLI (default: on PATH)"
    )
    args = parser.parse_args()

    client = OrchestratorClient(binary=args.binary)
    OrchestratorTUI(client=client, project_id=args.project).run()
