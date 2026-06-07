import subprocess

import pytest

from orchestrator_tui.client import OrchestratorClient, OrchestratorError


def fake_runner(returncode=0, stdout="", stderr=""):
    """A runner stub that records the args it was called with."""
    calls: list[list[str]] = []

    def run(args: list[str]) -> subprocess.CompletedProcess:
        calls.append(args)
        return subprocess.CompletedProcess(
            args=args, returncode=returncode, stdout=stdout, stderr=stderr
        )

    run.calls = calls  # type: ignore[attr-defined]
    return run


def test_list_projects_parses_stdout_and_passes_args():
    runner = fake_runner(stdout='{"projects":[{"id":"p","name":"Proj"}]}')
    client = OrchestratorClient(runner=runner)

    assert client.list_projects() == [{"id": "p", "name": "Proj"}]
    assert runner.calls == [["project", "list"]]


def test_board_passes_project_id_and_returns_payload():
    runner = fake_runner(stdout='{"project":{"id":"p"},"features":[]}')
    client = OrchestratorClient(runner=runner)

    board = client.board("p")
    assert board["features"] == []
    assert runner.calls == [["board", "p"]]


def test_nonzero_exit_raises_orchestrator_error_from_stderr():
    runner = fake_runner(returncode=3, stderr="Daemon is not running.\n")
    client = OrchestratorClient(runner=runner)

    with pytest.raises(OrchestratorError) as exc:
        client.list_projects()
    assert "not running" in str(exc.value)
    assert exc.value.exit_code == 3
