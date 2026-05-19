# P2.0 BE Service Contracts + Extraction Recon

Recon for extracting selection/lifecycle policy out of MCP tool closures into callable services. No behavior change in this task.

## Baseline (parity oracle)

- `bun install` was required (deps were missing: `yaml`). After install: **`bun test` = 313 pass, 0 fail** across 15 files. This is the parity baseline. The `BOGUS_STATE` warning is an intentional fixture, not a failure.
- **Parity oracle file:** `src/tools/__tests__/pipeline-tools.test.ts` — covers `describe('advance tool')`, `'block tool'`, `'unblock tool'`, `'revert tool'`, `'terminate tool'`, `'lifecycle integration'`.
- **GAP — no `get_next_task` tool test exists.** pipeline-tools.test.ts imports `registerAdvance/Revert/Terminate/Block/Unblock` only — not `registerGetNextTaskTool`. So the plan's claim "the existing get-next-task tool test is the parity oracle" (Tasks 0.3) is **false**. Mitigation: Task 0.2's new service test is the selection oracle; Task 0.3 must **add** a minimal `get_next_task` tool test (none exists) to lock the adapter's MCP response shape.

## Test-location convention (plan path corrections)

BE tests are **colocated**, not under `__tests__` for repos/services:
- repo tests: `src/repos/projects.test.ts`, `src/repos/features.test.ts`, … (NOT `src/repos/__tests__/`).
- only `src/tools/__tests__/` exists; no `src/repos/__tests__/`, no `src/services/__tests__/`.
- **Correction:** new tests go at `src/services/selection.test.ts`, `src/services/lifecycle.test.ts`; the project-find test extends `src/repos/projects.test.ts` (or `src/repos/projects-find.test.ts` colocated). Ignore the plan's `__tests__/` paths for repos/services.

## Pinned types

```ts
// src/domain/types.ts
export type Result<T> =
  | { success: true; data: T }
  | { success: false; error: string; code?: string };

export interface Project { id; name; summary; description?; version; createdAt:Date; modifiedAt:Date; searchVector?; tags?; }
export interface Task {
  id; projectId?; featureId?; title; summary; description?; status;
  priority: Priority; complexity:number; blockedBy:string[]; blockedReason?;
  relatedTo:string[]; version:number; lastModifiedBy?; createdAt:Date; modifiedAt:Date; searchVector?; tags?;
}
```

```ts
// src/repos/base.ts
ok<T>(data:T): Result<T>
err<T>(error:string, code?:string): Result<T>
queryOne<T>(sql,params?): T|null ; queryAll<T> ; execute(sql,params?):number ; now() ; generateId()
```

```ts
// src/config (dir: src/config/index.ts)
getNextState(entityType:'feature'|'task', currentState:string): string|null
getPrevState(...): string|null
isTerminal(entityType, state): boolean
getPipelinePosition(entityType, state): string|null
getPipeline(entityType): PipelineInfo
EXIT_STATE: string   // WILL_NOT_IMPLEMENT
```

```ts
// src/services/status-validator.ts
type ContainerType = 'project'|'feature'|'task'
isTerminalStatus(ct, status): boolean ; getAllowedTransitions ; isValidTransition ; isStatusValid
// src/services/workflow.ts
getWorkflowState(ct, id): Result<WorkflowState>   // read-only; currentStatus,nextStatus,isTerminal,isBlocked,blockedBy,...
```

```ts
// src/tools/pipeline-helpers.ts (importable, already non-closure)
parseJsonArray(json): string[] ; getTable(ct):'tasks'|'features' ; autoUnblock(id): {id,type}[] ; findAffectedDependents(id)
```

## DECISION TO CONFIRM — `getNextTask` return shape (parity-sensitive)

`src/tools/get-next-task.ts` does `queryOne<any>(sql)` and emits the **raw snake_case DB row** in its MCP response (it does NOT use `rowToTask`). Two options for the service:

- **(A) `Result<TaskRow | null>` — raw row, parity-exact.** MCP get_next_task output is byte-identical. GUI `tasks/next` maps the row → clean shape itself. Guarantees zero MCP behavior change.
- **(B) `Result<Task | null>` — mapped via existing `rowToTask`.** Cleaner for everyone; but it *changes* the MCP get_next_task payload (raw row → mapped Task). No test catches this (no get_next_task test exists), so it's an undetected behavior change.

**Recommendation: (A)** — the locked principle is "MCP behavior stays identical." Cleanliness for the GUI is the adapter's job, not a justification to silently change a legacy MCP payload. The plan's stated `Result<Task|null>` should be corrected to `Result<TaskRow|null>` unless the user explicitly wants the MCP payload modernized.

## Target service signatures (pending the decision above)

```ts
// src/services/selection.ts
export function getNextTask(p:{projectId?:string;featureId?:string;priority?:string}): Result<TaskRow|null>;  // (A)

// src/services/lifecycle.ts  (verbatim moves of advance/block/unblock transaction bodies + checkFeatureSideEffects + validateBlockedByInput)
export function advanceEntity(p:{containerType:'task'|'feature';id:string;version:number}): Result<AdvanceOutcome>;
export function blockEntity(p:{containerType:'task'|'feature';id:string;version:number;blockedBy:string[]|'NO_OP';blockedReason?:string}): Result<BlockOutcome>;
export function unblockEntity(p:{/* mirror unblock tool */}): Result<UnblockOutcome>;

// src/repos/projects.ts (addition)
export function findProjectByExactName(name:string): Result<{match:Project|null;candidates:Project[]}>;
```

`AdvanceOutcome`/`BlockOutcome` = exactly the data the current closures compute (entity, oldStatus/newStatus, pipelinePosition, unblockedEntities, featureTransition, featureUnblockedEntities, addedBlockers, totalBlockers). Adapters re-apply the existing `createSuccessResponse/createErrorResponse` message strings so MCP text output is unchanged.

## Public surface — deep imports, not barrels (decision 2026-05-20)

The new `services/selection` and `services/lifecycle` modules are **not** re-exported from `src/services/index.ts` or `src/index.ts`. Consumers (including `task-orchestrator-gui`) compose them via deep source imports (`@allpepper/task-orchestrator/src/services/selection`), matching the existing pattern the GUI repo already uses for `repos/*`, `db/migrate`, `config`, etc. — and matching how `getNextTask` / `advanceEntity` are wired into MCP tools internally. Rationale: this package has no `exports` map; deep imports already are the accepted public surface; adding a barrel would create two ways to consume the same thing and invite drift. If a curated public API is ever needed, that's a separate, explicit decision.

## Error-code boundary (decision 2026-05-20)

`blockEntity` / `unblockEntity` split their outer `try` so that pre-transaction input-validation throws (`validateBlockedByInput`, `normalizeUnblockInput`) return `err(message, 'VALIDATION_ERROR')` and any other thrown error returns `err(message, 'INTERNAL_ERROR')`. Earlier drafts mapped everything to `VALIDATION_ERROR`, which would have made unexpected DB/internal failures look like user-input faults to the GUI consumer. MCP payload parity is preserved (existing `pipeline-tools.test.ts` block/unblock describes assert `success===false` + message substrings; none assert on `code` or its absence — verified 2026-05-20).
