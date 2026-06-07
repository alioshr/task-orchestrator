import json
import subprocess

import pytest

from orchestrator_tui.client import OrchestratorClient, OrchestratorError


def fake_runner(returncode=0, stdout="", stderr=""):
    """A runner stub that records the args (and any stdin) it was called with."""
    calls: list[list[str]] = []
    inputs: list = []

    def run(args: list[str], input=None) -> subprocess.CompletedProcess:
        calls.append(args)
        inputs.append(input)
        return subprocess.CompletedProcess(
            args=args, returncode=returncode, stdout=stdout, stderr=stderr
        )

    run.calls = calls  # type: ignore[attr-defined]
    run.inputs = inputs  # type: ignore[attr-defined]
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


def test_task_edit_pipes_json_payload_to_stdin():
    runner = fake_runner(stdout='{"entity":{"id":"t1"}}')
    client = OrchestratorClient(runner=runner)

    payload = {"version": 2, "title": "X", "sections": {"Plan": "new"}}
    client.edit_task("t1", payload)
    assert runner.calls == [["task", "edit", "t1"]]
    assert json.loads(runner.inputs[0]) == payload


def test_feature_edit_pipes_json_payload():
    runner = fake_runner(stdout='{"entity":{"id":"f1"}}')
    client = OrchestratorClient(runner=runner)

    client.edit_feature("f1", {"version": 1, "summary": "s"})
    assert runner.calls == [["feature", "edit", "f1"]]
    assert json.loads(runner.inputs[0]) == {"version": 1, "summary": "s"}


def test_create_feature_pipes_json_under_the_project():
    runner = fake_runner(stdout='{"id":"f-new"}')
    client = OrchestratorClient(runner=runner)

    out = client.create_feature("p1", {"name": "Billing", "priority": "LOW", "summary": "pay"})
    assert out == {"id": "f-new"}
    assert runner.calls == [["feature", "create", "p1"]]
    assert json.loads(runner.inputs[0]) == {"name": "Billing", "priority": "LOW", "summary": "pay"}


def test_create_task_pipes_json_under_the_feature():
    runner = fake_runner(stdout='{"id":"t-new"}')
    client = OrchestratorClient(runner=runner)

    client.create_task("f1", {"title": "X", "priority": "MEDIUM", "complexity": 2, "summary": "s"})
    assert runner.calls == [["task", "create", "f1"]]
    assert json.loads(runner.inputs[0])["complexity"] == 2


def test_nonzero_exit_raises_orchestrator_error_from_stderr():
    runner = fake_runner(returncode=3, stderr="Daemon is not running.\n")
    client = OrchestratorClient(runner=runner)

    with pytest.raises(OrchestratorError) as exc:
        client.list_projects()
    assert "not running" in str(exc.value)
    assert exc.value.exit_code == 3
