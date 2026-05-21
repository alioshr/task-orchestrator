# P2 Execute Loop — Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Give an agent a closed discover→execute loop (`resolve project → next task → task context → start → complete/block`) over coarse HTTP, with all selection/lifecycle policy living in the BE — not the GUI repo.

**Architecture:** P2.0 first extracts selection + lifecycle orchestration out of the BE's MCP tool closures into callable `task-orchestrator` services; MCP tools become thin adapters over them. Then `task-orchestrator-gui` bumps the dependency and P2.a adds four endpoints that compose those services (reads) and `repos/*` (context-bundle aggregation only).

**Tech Stack:** Bun, TypeScript, `bun test`, `Bun.serve`. Two sibling repos: BE `~/Documents/dev/personal/task-orchestrator` (npm `@allpepper/task-orchestrator`), GUI `~/Documents/dev/personal/task-orchestrator-gui`. Source of truth for all contracts/decisions: `docs/plans/2026-05-18-task-orchestrator-gui-design.md` (P2 section).

**Conventions:** Every commit solely user-authored (no AI attribution). One commit per green task. `bun test` / `bun run typecheck` (never npm/node). Each task ≤ ~4 files.

---

## Phase P2.0 — BE service extraction (repo: `task-orchestrator`)

> Goal: callable services that both MCP and the new HTTP API compose. MCP behavior must stay identical (proven by the existing tool tests staying green).

### Task 0.1: Recon + service contract pin (reviewable artifact, no behavior change)

**Files:**
- Read: `src/tools/get-next-task.ts`, `src/tools/advance.ts`, `src/tools/block.ts`, `src/tools/unblock.ts`, `src/tools/pipeline-helpers.ts`, `src/config.ts` (or `src/config/`), `src/repos/base.ts`, `src/repos/tasks.ts`, `src/repos/projects.ts`, `src/domain/types.ts`, `src/services/status-validator.ts`, `src/services/workflow.ts`
- Read: `src/tools/__tests__/` (the existing get-next-task / advance / block tests — the parity oracle)
- Create: `docs/p2-0-service-contracts.md`

**Step 1:** Read every file above. Extract and write into `docs/p2-0-service-contracts.md`:
- exact `Result<T>` shape + `ok`/`err` signatures from `repos/base`
- exact `Task` / `Project` domain types
- exact `config` exports used by advance: `getNextState`, `isTerminal`, `getPipelinePosition`, `getPipeline`, `EXIT_STATE`
- exact `searchTasks` signature; confirm whether any project name/search query exists (it does not as of recon — `repos/projects.ts` has `getProject(id)`/`createProject` only)
- the exact list of existing tool tests that will serve as the parity oracle (file paths + test names)

**Step 2:** In the same doc, define the target service module signatures (no implementation yet):

```ts
// src/services/selection.ts
export function getNextTask(params: {
  projectId?: string; featureId?: string; priority?: string;
}): Result<Task | null>;   // null = no matching NEW unblocked task

// src/services/lifecycle.ts
export function advanceEntity(p: { containerType: 'task'|'feature'; id: string; version: number }): Result<AdvanceOutcome>;
export function blockEntity(p: { containerType: 'task'|'feature'; id: string; version: number; blockedBy: string[] | 'NO_OP'; blockedReason?: string }): Result<BlockOutcome>;
export function unblockEntity(p: { containerType: 'task'|'feature'; id: string; version: number; /* …mirror unblock tool… */ }): Result<UnblockOutcome>;

// src/repos/projects.ts (addition)
export function findProjectByExactName(name: string): Result<{ match: Project | null; candidates: Project[] }>;
```

Pin `AdvanceOutcome` / `BlockOutcome` to exactly the data the current MCP closures compute (entity, oldStatus/newStatus, pipelinePosition, unblockedEntities, featureTransition, featureUnblockedEntities, addedBlockers, totalBlockers). The HTTP envelope is derived from these later — not invented here.

**Step 3:** Commit.

```bash
git add docs/p2-0-service-contracts.md
git commit -m "docs: P2.0 BE service contracts + extraction recon"
```

---

### Task 0.2: Extract `getNextTask` selection service (TDD)

**Files:**
- Create: `src/services/selection.ts`
- Test: `src/services/__tests__/selection.test.ts`

**Step 1 — failing test:** in a migrated temp DB, seed a project with three NEW tasks (HIGH/complexity 5, HIGH/complexity 2, LOW) + one blocked HIGH task. Assert `getNextTask({projectId})` returns the HIGH/complexity-2 task (priority then complexity then created_at, blocked excluded), and returns `ok(null)` when none match. Use the same DB-setup helpers the existing tool tests use (from Task 0.1 recon).

**Step 2:** `bun test src/services/__tests__/selection.test.ts` → FAIL (module absent).

**Step 3 — implement:** move the SQL + selection logic verbatim from `src/tools/get-next-task.ts` (the `conditions`/`values`/`ORDER BY … LIMIT 1` block and `queryOne`) into `getNextTask(params): Result<Task|null>` returning `ok(row ?? null)` / `err(...)`. No behavior change.

**Step 4:** `bun test src/services/__tests__/selection.test.ts` → PASS. Also run the full BE suite: `bun test` → still green.

**Step 5 — commit:**

```bash
git add src/services/selection.ts src/services/__tests__/selection.test.ts
git commit -m "feat: extract getNextTask selection service (logic moved from MCP tool)"
```

### Task 0.3: `get-next-task` MCP tool → thin adapter

**Files:** Modify `src/tools/get-next-task.ts`; (no new test — the **existing** get-next-task tool test is the parity oracle)

**Step 1:** Replace the inline SQL/closure body with a call to `getNextTask(params)`; keep the exact MCP response shaping (`createSuccessResponse('No available tasks found…', null)` when `null`, else `'Next task retrieved successfully', row`; `createErrorResponse` on `err`).

**Step 2:** `bun test` (full suite, incl. the existing get-next-task tool test) → all PASS (proves MCP-equivalent).

**Step 3 — commit:** `refactor: get-next-task MCP tool now adapts the selection service`

---

### Task 0.4: Extract `advanceEntity` lifecycle service (TDD)

**Files:**
- Create: `src/services/lifecycle.ts`
- Test: `src/services/__tests__/lifecycle-advance.test.ts`

**Step 1 — failing test:** migrated temp DB. Cover, mirroring the existing advance tool test cases (from Task 0.1): happy transition (NEW→ACTIVE) returns `oldStatus`/`newStatus`/`pipelinePosition`; version conflict → `err(code:'CONFLICT')`; terminal → `err(code:'INVALID_OPERATION')`; blocked → `err(code:'BLOCKED')`; not found → `err(code:'NOT_FOUND')`; parent-feature auto-advance side-effect fires; auto-unblock on CLOSED fires.

**Step 2:** run → FAIL (module absent).

**Step 3 — implement:** move the entire `advance` `transaction(() => { … })` body **plus** `checkFeatureSideEffects` and the `autoUnblock` usage from `src/tools/advance.ts` into `advanceEntity(...)` in `lifecycle.ts`, returning `Result<AdvanceOutcome>` (the pinned shape). Keep `transaction()`, `getNextState`, `isTerminal`, `getPipelinePosition`, `autoUnblock` exactly as used. Pure move — no policy change.

**Step 4:** run target test → PASS; `bun test` full suite → green.

**Step 5 — commit:** `feat: extract advanceEntity lifecycle service (orchestration moved from MCP tool)`

### Task 0.5: `advance` MCP tool → thin adapter

**Files:** Modify `src/tools/advance.ts`

**Step 1:** Replace closure body with `advanceEntity(params)`; keep the exact MCP message/`graphHints` shaping and `createSuccessResponse/createErrorResponse` mapping.

**Step 2:** `bun test` full suite (incl. existing advance tool test) → all PASS.

**Step 3 — commit:** `refactor: advance MCP tool now adapts the lifecycle service`

### Task 0.6: Extract `blockEntity` / `unblockEntity`; block/unblock tools → adapters (TDD)

**Files:**
- Modify: `src/services/lifecycle.ts` (add `blockEntity`, `unblockEntity`)
- Modify: `src/tools/block.ts`, `src/tools/unblock.ts`
- Test: `src/services/__tests__/lifecycle-block.test.ts`

**Step 1 — failing test:** migrated temp DB; mirror existing block/unblock tool tests: merge/idempotent blockers; NO_OP requires reason; terminal/conflict/not-found error codes; unblock removes blockers. (Move `validateBlockedByInput` into `lifecycle.ts` as a non-exported helper.)

**Step 2:** run → FAIL.

**Step 3 — implement:** move the `block` transaction body + `validateBlockedByInput` into `blockEntity(...)`; do the equivalent for `unblock` → `unblockEntity(...)`. Rewrite both MCP tools as thin adapters preserving their exact response shaping.

**Step 4:** target test PASS; `bun test` full suite (incl. existing block/unblock tool tests) → green.

**Step 5 — commit:** `feat: extract blockEntity/unblockEntity; block/unblock tools adapt the service`

### Task 0.7: `findProjectByExactName` (TDD)

**Files:** Modify `src/repos/projects.ts`; Test `src/repos/__tests__/projects-find.test.ts` (match existing repo test location from 0.1)

**Step 1 — failing test:** seed projects "Alpha", "alpha" (case), "Beta". `findProjectByExactName('Alpha')` → `ok({match: Alpha, candidates:[Alpha]})`; `'Nope'` → `ok({match:null, candidates:[]})`; if exact name is non-unique, `ok({match:null, candidates:[…all exact matches…]})` (caller maps that to AMBIGUOUS). Decide case-sensitivity to match the BE's existing name semantics (confirm in 0.1; default: exact, case-sensitive).

**Step 2:** run → FAIL.

**Step 3 — implement:** add `findProjectByExactName` querying `projects` by exact `name`, mapping rows via the existing row→`Project` mapper in that file.

**Step 4:** target test PASS; `bun test` full suite green.

**Step 5 — commit:** `feat: add findProjectByExactName repo (exact, candidate-aware)`

### Task 0.8: Version bump + consumption logistics

**Files:** Modify `package.json` (BE `version`); produce a consumable build.

**Step 1 — DECISION (record in commit body):** how the GUI consumes the changed BE — (a) `npm publish` a new patch/minor and pin it, or (b) local link / `file:`/`bun link` for now, publish before P2.a ships. Recommendation: **(b) local link during P2.0→P2.a**, publish once P2.a's execute-loop acceptance is green, to avoid publishing churn mid-slice. This is a logistics call — surface it to the user if unsure rather than guessing.

**Step 2:** bump version per semver (new callable services = minor). `bun test` full suite green. `bun run build`/pack as the BE normally ships (confirm its build script in 0.1).

**Step 3 — commit:** `chore: vX.Y.0 — callable selection/lifecycle services; MCP tools are adapters`

---

## Phase P2.a-dep — GUI dependency bump (repo: `task-orchestrator-gui`)

### Task 1.0: Bump `@allpepper/task-orchestrator`; re-verify quarantine + seam

**Files:** Modify `package.json`, lockfile.

**Step 1:** Point the dep at the new BE (published version or the agreed local link). `bun install`.
**Step 2:** `bun run typecheck` → first-party clean; re-check the 3 quarantined BE diagnostics (count/identity may shift — update the Risks/Deferred quarantine note in the design doc if so). `bun run typecheck:full` expected red only on quarantined BE diagnostics.
**Step 3:** `bun test` → existing 53 still green (seam + Phase 1 macro unaffected). The boot smoke still passes.
**Step 4 — commit:** `chore: bump @allpepper/task-orchestrator to the service-extracted build`

---

## Phase P2.a — Execute-loop endpoints (repo: `task-orchestrator-gui`)

> Reuse Phase 1 invariants: `{success:true,data}` / `{success:false,code,error,details?}`, 200/422/500 mapping, always-JSON handler, structural-guard-then-domain split. Routing slots into existing `src/server/http.ts`. Test split (locked): per-route contract tests via `buildFetchHandler()`; ONE out-of-process boot smoke; ONE out-of-process execute-loop acceptance.

### Task 2.1: BE-service adapter + envelope mapper + lifecycle request-body pin

**Files:**
- Create: `src/agent/adapter.ts` (maps BE `Result`/outcomes → P2.a envelope), `src/agent/contracts.ts`
- Test: `tests/agent/adapter.test.ts`

**Step 1 — failing test:** `Result` `ok` → `{success:true,data}`; `err` with codes → mapped P2.a `code` (`CONFLICT`→handled server-side not surfaced; `NOT_FOUND`→422 `NOT_FOUND`; `INVALID_OPERATION`→422 `ILLEGAL_TRANSITION`/`TASK_TERMINAL` per message; `BLOCKED`→422 `TASK_BLOCKED`; `VALIDATION_ERROR`→422). Pin request bodies in `contracts.ts`: `start` bodyless; `complete` body shape from the lifecycle service return (confirm via P2.0 contracts doc); `block` requires `{ reason: string, blockedBy?: string[] }` — finalized against `blockEntity`'s contract (`POST /block` must not ship underspecified).

**Step 2:** FAIL. **Step 3:** implement mapper + contracts. **Step 4:** PASS. **Step 5 — commit:** `feat: P2.a BE→envelope adapter + lifecycle request contracts`

### Task 2.2: `GET /agent/projects/resolve?name=` (exact-match)

**Files:** Modify `src/server/http.ts`; Create `src/agent/resolve-project.ts`; Test `tests/server/resolve-project.test.ts`

**Step 1 — failing test (via `buildFetchHandler()`):** exact single → 200 `{success:true,data:{project:{id,name}}}`; none → 200 `{success:true,data:{project:null,reason:"NOT_FOUND"}}`; ambiguous → 422 `{success:false,code:"AMBIGUOUS_PROJECT",…candidates}`; missing `name` query → 422 structural `MISSING_FIELD`.
**Step 2:** FAIL. **Step 3:** route + compose `findProjectByExactName`; identity-only projection `{id,name}`. **Step 4:** PASS. **Step 5 — commit:** `feat: GET /agent/projects/resolve (exact-match, candidate-aware)`

### Task 2.3: `GET /agent/tasks/next?projectId=`

**Files:** Modify `src/server/http.ts`; Create `src/agent/next-task.ts`; Test `tests/server/next-task.test.ts`

**Step 1 — failing test:** ready task → 200 `{success:true,data:{task:{…}}}`; none → 200 `{success:true,data:{task:null,reason:"NO_READY_TASK"}}`; missing/invalid `projectId` → 422 structural.
**Step 2:** FAIL. **Step 3:** route + compose `getNextTask`. **Step 4:** PASS. **Step 5 — commit:** `feat: GET /agent/tasks/next (compose selection service)`

### Task 2.4: `GET /agent/tasks/:id/context`

**Files:** Modify `src/server/http.ts`; Create `src/agent/task-context.ts`; Test `tests/server/task-context.test.ts`

**Step 1 — failing test:** for a planned story's task, 200 bundle = `task{id,title,summary,priority,complexity,status,version,sections{}}`, `feature{id,name,summary,sections{}}`, `project{id,name}`, `blockedBy[{id,title,status}]`, `blocks[{id,title,status}]`; unknown id → 422 `NOT_FOUND`. No siblings key.
**Step 2:** FAIL. **Step 3:** assemble via `repos/*` reads only (getTask, getFeature, getProject, getSections) + `getWorkflowState` for blocked state; resolve blockedBy/blocks ids → `{id,title,status}`. **Step 4:** PASS. **Step 5 — commit:** `feat: GET /agent/tasks/:id/context (repos read bundle)`

### Task 2.5: `POST /agent/tasks/:id/{start,complete,block}`

**Files:** Modify `src/server/http.ts`; Create `src/agent/lifecycle.ts`; Test `tests/server/lifecycle.test.ts`

**Step 1 — failing test:** `start` (bodyless) NEW→ACTIVE → 200 transition; `complete` advance toward terminal → 200; `block` `{reason}` → 200 blocked; illegal transition → 422 `ILLEGAL_TRANSITION`; terminal → 422 `TASK_TERMINAL`; blocked-advance → 422 `TASK_BLOCKED`; unknown id → 422 `NOT_FOUND`. **Version is server-side**: handler does `getTask`→read `version`→call service with it; never required in the request body. Stale-version retry-once-then-`err` is internal.
**Step 2:** FAIL. **Step 3:** route + compose `advanceEntity`/`blockEntity`; server-side version fetch; map via Task 2.1 adapter. **Step 4:** PASS. **Step 5 — commit:** `feat: POST /agent/tasks/:id/{start,complete,block} (compose lifecycle services)`

### Task 2.6: Thin execute skill + execute-loop acceptance (the gate)

**Files:** Create `skills/orchestrator-execute-v2/SKILL.md`; Test `tests/acceptance/execute-loop.test.ts`; Modify `docs/plans/2026-05-18-spike-results.md`

**Step 1 — failing test (ONE out-of-process):** boot the server on an ephemeral port; using only the thin skill's documented shapes, drive `resolve → next → context → start → complete` against a planned story; assert each step's contract and that the task reaches a terminal status, in a small bounded call count. Also keep the existing single boot smoke.
**Step 2:** FAIL. **Step 3:** write the thin skill (endpoint list, JSON shapes, "use these endpoints, do not touch MCP or create entities individually"); ensure the loop passes. **Step 4:** PASS; full `bun test` green; record call count + transcript snippet in spike-results. **Step 5 — commit:** `feat: thin execute skill + P2.a execute-loop acceptance gate`

**P2.a gate:** agent closes resolve→execute in a bounded call count with correct transitions and zero reimplemented policy in the GUI repo → P2.a validated; proceed to P2.b/P2.c.

---

## Open logistics (decide during execution, not blockers now)

- **BE consumption (Task 0.8):** local link vs publish. Recommended: link through P2.0/P2.a, publish at the P2.a gate.
- **Quarantine drift (Task 1.0):** the 3 known BE strict-mode diagnostics may change once new service files exist; update the design doc's Risks/Deferred note, do not weaken the gate.
- **`complete` semantics:** "complete" = advance toward the terminal CLOSED state via `advanceEntity`; confirm against the BE pipeline in Task 0.1 (it may take >1 advance — decide in 2.5 whether `complete` is one step or advance-to-terminal; default: one step, matching MCP `advance`).
