# Deferred MCP tools (dropped in v4.0)

> **Status (2026-06-07): `revert` and `terminate` have been REBUILT** as
> HTTP-native operations — see the per-section notes below. `manage-dependency`,
> `sync`, and `query-container`'s graph-context assembly remain deferred.

The v4.0 consolidation deleted the MCP layer (`src/server.ts`, `src/tools/`,
`@modelcontextprotocol/sdk`). Most of the 25 MCP tools were thin adapters over
`src/services/*` / `src/repos/*`, so their logic survives and is reachable from
the HTTP layer.

Five capabilities had logic that did **not** live in a reusable service and so
were lost with the MCP layer:

- **4 fully inline tools** — `revert`, `terminate`, `manage-dependency`, `sync`
  (logic written directly in the tool handler, never extracted). No HTTP
  consumer used them.
- **1 partial case** — `query-container`, otherwise a thin adapter, also held a
  graph-context assembly (the `extractFilePathsFromSection` parser + the
  `findAtomsByPaths`/`buildGraphContext` wiring) that no surviving service
  contains. See the last section.

These were dropped rather than ported, to be rebuilt as HTTP-native features
when a consumer (the GUI) needs them. `revert` and `terminate` are the ones we
know we'll want.

## Recovery anchor

All four files exist in full at commit **`527c3af`** (`fix: deterministic
candidate order in findProjectByExactName`) — the last commit before the v4.0
removal. Recover any of them with:

```sh
git show 527c3af:src/tools/revert.ts
git show 527c3af:src/tools/terminate.ts
git show 527c3af:src/tools/manage-dependency.ts
git show 527c3af:src/tools/sync.ts
```

The supporting helpers they relied on (`getPrevState`, `isTerminal`,
`getPipelinePosition`, `EXIT_STATE`, `getPipeline` from `src/config`;
`getTable`, `autoUnblock`, `findAffectedDependents` from
`src/services/pipeline-helpers.ts`; `transaction`, `queryOne`, `execute`, `now`
from the repo/db layer) all still exist post-v4 — only the orchestration glue
was removed. When re-introducing, extract that glue into `src/services/*` and
expose it via an HTTP endpoint (mirroring how `advanceEntity`/`blockEntity`
became `POST /agent/tasks/:id/{start,complete,block}`).

---

## 1. `revert` — step a task/feature one pipeline state backward

> **✅ REBUILT (2026-06-07).** `revertEntity` in `src/services/lifecycle.ts`
> (sibling of `advanceEntity`), exposed at `POST /ui/{tasks,features}/:id/revert`
> and bound to the TUI `b` key. Guards/invariants below were ported as designed.

**Was:** `src/tools/revert.ts` (116 lines). Signature: `{ containerType, id, version }`.

**Logic / invariants:**
- Optimistic locking on `version` (CONFLICT if mismatch).
- Refuses from terminal states (CLOSED, WILL_NOT_IMPLEMENT) — `INVALID_OPERATION`.
- Refuses from the first pipeline state (`getPrevState` returns null) — `INVALID_OPERATION`.
- Otherwise `UPDATE status = prevState, version + 1, modified_at`, returns the
  new `pipelinePosition`.
- Whole thing wrapped in a single `transaction()`.

**Re-introduce as:** `revertEntity` in `src/services/lifecycle.ts` (sibling of
`advanceEntity`), exposed via e.g. `POST /agent/tasks/:id/revert`.

## 2. `terminate` — force a task/feature to WILL_NOT_IMPLEMENT

> **✅ REBUILT (2026-06-07), as an enhancement to the existing freeform move
> rather than a new tool.** A human already terminates by moving an entity to
> `WILL_NOT_IMPLEMENT` (TUI `w` → `moveEntity`), which already runs the feature
> cascade. The missing piece — surfacing the **stranded dependents** that
> terminate does NOT auto-unblock — was added: the shared transition core now
> returns `affectedDependents` (for the terminated entity and, when the cascade
> rolls a parent feature to WNI, the feature's dependents), and the TUI warns
> "N dependent(s) still blocked — reassess". The old tool's terminal-state
> refusal is intentionally NOT reintroduced (freeform move is a human override).

**Was:** `src/tools/terminate.ts` (231 lines). Signature: `{ containerType, id, version, reason? }`.

**Logic / invariants:**
- Optimistic locking; refuses if already terminal.
- Sets status to `EXIT_STATE` (WILL_NOT_IMPLEMENT), preserving
  `blocked_by`/`blocked_reason`.
- Does **NOT** auto-unblock dependents — instead returns `affectedDependents`
  (via `findAffectedDependents`) with a warning that they must be manually
  reassessed.
- Feature side-effects when terminating a **task** (`checkFeatureSideEffectsOnTerminate`):
  if all sibling tasks of the parent feature are terminal, then —
  - all WILL_NOT_IMPLEMENT → feature set to WILL_NOT_IMPLEMENT (and its own
    affected dependents reported);
  - at least one CLOSED → feature auto-advanced to its last pipeline state and
    its dependents auto-unblocked (`autoUnblock`).
- Single `transaction()`.

**Re-introduce as:** `terminateEntity` in `src/services/lifecycle.ts`, exposed
via e.g. `POST /agent/tasks/:id/terminate`. The feature-side-effect helper is
the non-trivial part — port it verbatim.

## 3. `manage_dependency` — create/delete BLOCKS and RELATES_TO links

**Was:** `src/tools/manage-dependency.ts` (232 lines). Signature: `{ operation: 'create'|'delete', fromId, toId, type: 'BLOCKS'|'RELATES_TO' }` (legacy `id`/`containerType` params were deprecated/unused in v3).

**Logic / invariants:**
- Resolves `fromId`/`toId` to task-or-feature by probing both tables
  (`resolveEntity`); dependencies can be cross-entity.
- Rejects self-dependency (`fromId === toId`).
- **BLOCKS:** refuses if either endpoint is terminal; mutates the *target's*
  `blocked_by` JSON array (idempotent add on create, filter on delete).
- **RELATES_TO:** symmetric — mutates `related_to` on both endpoints.
- Each write bumps `version` + `modified_at`. Single `transaction()`.

**Note / overlap:** the BLOCKS-create path is partially duplicated by the
planning macro's `addBlockedBy` (GUI `src/compose/deps.ts`). RELATES_TO and the
delete paths have no HTTP equivalent today.

**Re-introduce as:** a `dependency` service + HTTP endpoint(s); consider
unifying with `addBlockedBy`.

## 4. `sync` — bootstrap/reinitialize config + database

**Was:** `src/tools/sync.ts` (135 lines). Signature: `{ override?: boolean }`.

**Logic:**
- Creates the config file (if missing) and runs migrations (creating the DB if
  missing).
- If the DB already has records and `override` is not set → refuses with a
  warning.
- If `override: true` → closes the connection, renames the DB (+ `-wal`/`-shm`)
  to a timestamped `*.deprecated-*.sqlite` backup, reopens, runs a fresh
  migration, reloads config.

**Note / overlap:** plain bootstrap (config + migrations on first run) is
already covered by `src/bootstrap.ts` and the HTTP runtime's startup
(`ensureDefaultTemplates`). The genuinely unique behavior here is the
**`override` = backup-and-recreate** reset. Re-introduce only that part if/when
a "reset workspace" affordance is needed (likely an admin/maintenance endpoint,
not part of the agent loop).

---

## Also dropped: `query-container`'s graph-context assembly

`query-container` was otherwise a thin adapter over read repos, but it also held
two pieces of non-repo logic that no surviving service contains: the pure helper
`extractFilePathsFromSection(content)` (parses a task's context section into file
paths) and the wiring that fed those paths through `findAtomsByPaths` +
`buildGraphContext` to attach a knowledge-graph context bundle to a queried task.
The repos it called (`findAtomsByPaths`, `buildGraphContext`) still exist; only
this assembly + the parser were lost. Recover from the same anchor:
`git show 527c3af:src/tools/query-container.ts`. Rebuild as part of the
read/query HTTP surface (alongside the other `query-*`/`get-*` tools, which are
all deferred until the GUI needs them) — the task-context HTTP endpoint
(`src/agent/task-context.ts`) currently assembles its own coarse bundle without
this graph-context piece.
