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


def test_task_detail_passes_show_args_and_returns_payload():
    runner = fake_runner(stdout='{"task":{"id":"t1"},"sections":[{"title":"Plan","content":"x"}]}')
    client = OrchestratorClient(runner=runner)

    detail = client.task_detail("t1")
    assert detail["task"]["id"] == "t1"
    assert detail["sections"][0]["title"] == "Plan"
    assert runner.calls == [["task", "show", "t1"]]


def test_feature_detail_passes_show_args():
    runner = fake_runner(stdout='{"feature":{"id":"f1"},"sections":[]}')
    client = OrchestratorClient(runner=runner)

    assert client.feature_detail("f1")["feature"]["id"] == "f1"
    assert runner.calls == [["feature", "show", "f1"]]


def test_nonzero_exit_raises_orchestrator_error_from_stderr():
    runner = fake_runner(returncode=3, stderr="Daemon is not running.\n")
    client = OrchestratorClient(runner=runner)

    with pytest.raises(OrchestratorError) as exc:
        client.list_projects()
    assert "not running" in str(exc.value)
    assert exc.value.exit_code == 3
