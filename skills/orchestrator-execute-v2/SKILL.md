---
name: orchestrator-execute-v2
description: Use to execute Task Orchestrator work through the orchestrator CLI. Resolve a project, pick the next task, read context, start it, do the work, then complete or block it.
---

# Orchestrator Execute v2

Execute one task from Task Orchestrator through the CLI. The CLI is the agent
interface; do not call HTTP, MCP tools, or the database directly.

## Command Surface

Use `orchestrator`. If unavailable in this source checkout, use `bun run cli`
with the same arguments.

Run this once per session; it is idempotent:

```bash
orchestrator start
```

CLI stdout is machine-readable JSON. Human status lines go to stderr.

## One-Task Loop

If the user gives a `projectId`, use it directly. Otherwise resolve an exact,
case-sensitive project name:

```bash
orchestrator project resolve --name "<project name>" --pretty
```

If resolve returns `project: null`, ask the user which project to use or whether
to create one. Execution should not create new planned work.

If resolve fails with `AMBIGUOUS_PROJECT`, stop and ask the user which project
to use. Do not guess.

Pick the next ready task:

```bash
orchestrator task next --project "<project-id>" --pretty
```

If stdout has `{ "task": null, "reason": "NO_READY_TASK" }`, stop and report
that there is no ready task.

Fetch context once before starting:

```bash
orchestrator task context "<task-id>" --pretty
```

Read all of:

- `task.title`, `task.summary`, `task.description`
- `task.sections`
- `feature.sections` when present
- `blockedBy` and `blocks`

The `version` field is informational. Never pass it to lifecycle commands.

Start only a `NEW` task:

```bash
orchestrator task start "<task-id>" --pretty
```

If the task is already `ACTIVE`, do not call `start`; continue the work. If it
is terminal, stop.

## Doing The Work

Use the task sections as the source of truth:

- `Implementation Plan`: primary steps
- `Context Files`: files to inspect or edit
- `Verification`: commands or checks to run
- `Dependencies and Constraints`: blockers, ordering, non-goals
- `Recommended Agent`: guidance only; execute directly unless the user asked
  for delegation

Inspect the code before editing. Keep changes scoped to the task. Do not commit
unless the user asks.

Run the verification from the task when feasible. If the task gives no command,
run the narrowest useful tests or type checks. If verification cannot be run,
say why and do not complete unless the user explicitly accepts that risk.

## Complete Or Block

After implementation and passing verification, advance the task one step:

```bash
orchestrator task complete "<task-id>" --pretty
```

Read the returned `task.status`. If the configured pipeline has more states,
`complete` may advance to the next non-terminal state instead of `CLOSED`;
report the transition accurately.

If you cannot proceed because of missing information, external dependency, or a
real blocker, block instead of completing:

```bash
orchestrator task block "<task-id>" --reason "<clear blocker reason>" --pretty
```

Use `block` only when you are genuinely stuck. Failed tests you can fix are not
a blocker; keep working.

## Failure Handling

- Daemon down: run `orchestrator start`, then retry once.
- `TASK_BLOCKED`: fetch context and report blockers; do not force progress.
- `TASK_TERMINAL`: stop; the task is already done or exited.
- `NOT_FOUND`: re-check the ID from `task next` or ask the user.
- `MISSING_FIELD`: fix the command arguments.
- 5xx/internal: stop and report the server fault.

Run only one task per invocation unless the user explicitly asks to continue
through the queue.
