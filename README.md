# Task Orchestrator (v4)

Bun/TypeScript HTTP server for hierarchical work orchestration with SQLite
persistence, designed to be driven by AI agents.

v4 is **HTTP-only**. The MCP server and its ~25 tools were removed — the chatty
per-entity MCP choreography (≈75–90 calls to plan one feature) is replaced by a
small set of coarse, transactional HTTP endpoints where the server owns the
orchestration. Agents talk to it through two thin skills (planning + execute).

> Migrating from v3 (MCP)? The MCP tool layer is gone. Capabilities that have
> no HTTP equivalent yet (`revert`, `terminate`, dependency management, `sync`,
> graph-context assembly) are documented for rebuild-on-demand in
> [`docs/deferred-mcp-tools.md`](docs/deferred-mcp-tools.md).

## Core model

### Hierarchy

- `project` — stateless board container.
- `feature` — grouped work.
- `task` — executable work, optionally under a feature.
- `molecule` / `atom` — project-scoped knowledge graph (domains → file-pattern
  knowledge units). Persisted, but not yet exposed over HTTP (see deferred doc).

### Status philosophy

- `project` has no workflow status.
- `feature` and `task` follow linear, configurable pipelines.
- Terminal states: the pipeline's last state (default `CLOSED`) and the exit
  state `WILL_NOT_IMPLEMENT`.

### Blocking

- Blocking is stored on entities via `blocked_by` / `blocked_reason`.
- Related links are symmetric via `related_to`.

## Architecture

- Runtime: Bun · Language: TypeScript (ESM, strict) · Persistence: SQLite
  (`bun:sqlite`) · HTTP: `Bun.serve`.
- Entry points:
  - Launcher: `src/server/main.ts` (the `task-orchestrator` bin)
  - Boot (env-first seam): `src/boot/home.ts`
  - Runtime startup: `src/server/runtime.ts`
  - HTTP routes: `src/server/http.ts`
  - Planning macro: `src/compose/story.ts`
  - Agent endpoint handlers: `src/agent/*`
  - Config: `src/config/index.ts` · Migrations: `src/db/migrate.ts`

## Install & run

```bash
bun install
bun run start            # bun run src/server/main.ts
bun --watch run src/server/main.ts   # dev
```

Environment:
- `PORT` — HTTP port (default `3000`).
- `TASK_ORCHESTRATOR_HOME` — config/db location (see below).

## Storage & paths

`src/boot/home.ts` resolves the application home **before** any DB module loads:

- Default (macOS): `~/Library/Application Support/Task Orchestrator`
- Override: `TASK_ORCHESTRATOR_HOME=/custom/path`
- Legacy adoption: if the home has no `tasks.db` but a legacy
  `~/.task-orchestrator/tasks.db` exists, it is **copied** in (the original is
  never moved or deleted).

Files in the home: `config.yaml`, `tasks.db`.

## Bootstrapping

On startup the runtime: sets `TASK_ORCHESTRATOR_HOME` (boot/home) → runs
migrations (idempotent) → loads/validates config → ensures the default
templates exist → serves.

## Configuration

```yaml
version: "3.0"
pipelines:
  feature: [NEW, ACTIVE, CLOSED]
  task: [NEW, ACTIVE, CLOSED]
```

Rules: pipelines must start with `NEW`, include `ACTIVE`, end with `CLOSED`;
`WILL_NOT_IMPLEMENT` is always the exit state and must not appear in a pipeline.
Optional states by catalog order: feature `READY_TO_PROD`; task `TO_BE_TESTED`,
`READY_TO_PROD`. Once workflow data exists the pipeline is locked in the DB and
file edits are ignored.

Optimistic locking: mutable entities carry a `version`; the lifecycle endpoints
handle it server-side (clients never echo it back). IDs are UUID v4 stored as
32-char dashless hex.

## HTTP API

All responses are JSON. Success bodies are `{ success: true, data }`; failures
are `{ success: false, code, error, details? }`. Validation failures are `422`;
unexpected faults are `500`.

| Method & path | Purpose |
|---|---|
| `GET /healthz` | Liveness — `{ ok: true }`. |
| `POST /agent/projects` | Create a project. Body `{ name, summary, description? }` → `201 { data: { project: { id, name } } }`. Missing/blank `name` or `summary` → `422 MISSING_FIELD`. |
| `GET /agent/projects/resolve?name=` | Exact-name lookup. Unique → `200 { data: { project: { id, name } } }`; no match → `200 { data: { project: null, reason: "NOT_FOUND" } }`; ambiguous → `422 AMBIGUOUS_PROJECT` with `details.candidates`. |
| `POST /agent/stories:plan` | Plan a whole story (feature + tasks + template sections + BLOCKS deps) in ONE transactional macro. Validate-before-write; on failure nothing is persisted. |
| `GET /agent/tasks/next?projectId=` | Next `NEW`, unblocked task (priority → complexity → oldest), or `200 { data: { task: null, reason: "NO_READY_TASK" } }`. |
| `GET /agent/tasks/:id/context` | Coarse read bundle: task + its sections, parent feature + sections, project identity, and `blockedBy`/`blocks`. |
| `POST /agent/tasks/:id/start` | Advance one step (`NEW → ACTIVE`). |
| `POST /agent/tasks/:id/complete` | Advance one step (`ACTIVE → CLOSED`). |
| `POST /agent/tasks/:id/block` | Body `{ reason, blockedBy? }`; `reason` required. |

Workflow side effects (in the lifecycle services, applied by start/complete):
advancing refuses if blocked or terminal and version-checks; reaching `CLOSED`
auto-unblocks dependents; the first task `NEW → ACTIVE` can auto-advance its
feature, and when all sibling tasks become terminal the feature transitions
accordingly.

## Agent skills

Thin skills under `skills/` are the intended agent interface:

- `orchestrator-planning-v2` — plan a story in one `POST /agent/stories:plan`
  call (with project create/resolve).
- `orchestrator-execute-v2` — the discover→execute loop (resolve → next →
  context → start → complete | block).

## Testing & development

```bash
bun test            # full suite (unit + out-of-process HTTP acceptance)
bun run typecheck   # tsc --noEmit (strict)
```

## Package metadata

- NPM package: `@allpepper/task-orchestrator`
- Binary: `task-orchestrator` → `src/server/main.ts`
