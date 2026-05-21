---
name: orchestrator-execute-v2
description: Use to pick up and execute work from Task Orchestrator. Closes the discover→execute loop (resolve project → next task → context → start → complete) in a small bounded HTTP call count. The HTTP API is the only execute interface (there are no MCP tools).
---

# Orchestrator Execute v2

Pick up the next available task and drive it to completion via the agent HTTP
API. **Use only the endpoints below.** Do not query the database directly, and
do not orchestrate a transition out of more than one HTTP request.

## Base URL

`<baseUrl>` is the running server's URL (e.g. `http://localhost:3000`).

## The loop (one task)

```
1. GET  <baseUrl>/agent/projects/resolve?name=<project name>
2. GET  <baseUrl>/agent/tasks/next?projectId=<id>
3. GET  <baseUrl>/agent/tasks/<taskId>/context
4. POST <baseUrl>/agent/tasks/<taskId>/start
   ... do the work — read the bundle's task.sections + feature.sections ...
5. POST <baseUrl>/agent/tasks/<taskId>/complete
```

If a task can't be completed, replace step 5 with:

```
5'. POST <baseUrl>/agent/tasks/<taskId>/block
    body: { "reason": "...", "blockedBy": ["<uuid?>", ...] }
```

## Endpoints

### 1. `GET /agent/projects/resolve?name=<exact name>`

Exact-match project lookup. `name` is required and case-sensitive.

```
200 { success: true, data: { project: { id, name } } }       // unique match
200 { success: true, data: { project: null, reason: "NOT_FOUND" } } // no match — self-correct
422 { success: false, code: "AMBIGUOUS_PROJECT", details: { candidates: [{id,name}, ...] } }
422 { success: false, code: "MISSING_FIELD" }                // missing/blank name
```

### 2. `GET /agent/tasks/next?projectId=<uuid>`

Next NEW, unblocked task (highest priority, then lowest complexity, then
oldest). `projectId` is required.

```
200 { success: true, data: { task: { id, title, summary, priority, complexity,
                                     status, featureId, projectId, version } } }
200 { success: true, data: { task: null, reason: "NO_READY_TASK" } }  // success — nothing to do
422 { success: false, code: "MISSING_FIELD" }                          // missing/malformed projectId
```

### 3. `GET /agent/tasks/<id>/context`

The full read bundle the executing agent needs — fetch ONCE per task:

```
200 { success: true, data: {
        task: { id, title, summary, description?, priority, complexity, status,
                version, blockedReason, sections: { <title>: <content>, ... } },
        feature: { id, name, summary, description?, sections: { ... } } | null,
        project: { id, name } | null,
        blockedBy: [{ id, title, status }, ...],
        blocks:    [{ id, title, status }, ...]
      } }
422 { success: false, code: "NOT_FOUND" }                              // unknown id
422 { success: false, code: "MISSING_FIELD" }                          // malformed id
```

`task.sections` and `feature.sections` are the agent's instructions: read them
both. The `version` field is informational — never echo it back to the
lifecycle endpoints; the server handles it internally.

### 4. `POST /agent/tasks/<id>/start`

Bodyless. Advances the task one step (NEW → ACTIVE on a fresh task).

```
200 { success: true, data: { task: { ..., status, version },
                             transition: { from, to } } }
422 { success: false, code: "TASK_TERMINAL" }      // already at a terminal state
422 { success: false, code: "TASK_BLOCKED" }       // has blockers; cannot advance
422 { success: false, code: "ILLEGAL_TRANSITION" } // no next state from current
422 { success: false, code: "NOT_FOUND" }
422 { success: false, code: "MISSING_FIELD" }      // malformed id
```

### 5. `POST /agent/tasks/<id>/complete`

Bodyless. Advances one step (ACTIVE → CLOSED on an active task). Same response
shape and error codes as `/start`.

### 5'. `POST /agent/tasks/<id>/block`

Use when the task cannot proceed.

```
body: { "reason": "<required, non-blank>", "blockedBy": ["<uuid>", ...]  }
```

If `blockedBy` is omitted (or empty), the task is marked blocked with reason
only ("NO_OP" blocker). Unknown blocker ids → `422 VALIDATION_ERROR`.

```
200 { success: true, data: { task: { ..., version },
                             addedBlockers: [...], totalBlockers: [...] } }
422 { success: false, code: "TASK_TERMINAL" | "VALIDATION_ERROR"
                          | "MISSING_FIELD" | "NOT_FOUND" }
```

## Rules

- **One task per loop.** Resolve project once, pick `next`, read context, work,
  then start → (complete | block). Re-enter from step 1 for the next task.
- **Never** create features/tasks here. That's `orchestrator-planning-v2`.
- This HTTP API is the only execute interface — there are no MCP tools.
- A `200` from resolve with `data.project: null, reason: "NOT_FOUND"` is the
  no-match SUCCESS shape — re-check the project name with the user. Same for
  `NO_READY_TASK` from `next`. (A real `422` from resolve means `MISSING_FIELD`
  or `AMBIGUOUS_PROJECT` — those are genuine failures, not branchable success.)
- Treat every 5xx as a server fault and stop; do not retry blindly.
