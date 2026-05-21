# Task Orchestrator GUI — Design & Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Phase 1 is execution-ready. Phases 2+ are deliberately sketch-level and MUST be expanded into bite-sized tasks only after the Phase 1 spike is reviewed and validated.

**Goal:** Replace the ~75–90-MCP-round-trip planning choreography with a small set of coarse, validated, agent-first HTTP endpoints, composed in a new repo that owns server lifecycle and (later) hosts a native GUI.

**Architecture:** `task-orchestrator-gui` is a composition root. It depends on `@allpepper/task-orchestrator` (unchanged BE: SQLite domain, repos, services, templates) and builds a plain-HTTP coarse API on top by importing the BE's repo/service functions. The Phase 1 macro uses validate-before-write plus best-effort compensation rather than one outer transaction, because the BE's current task/section repos cannot be nested inside the exported transaction helper. MCP stays in the BE as a legacy adapter; agents migrate to thin skills that call this API. No BE changes are required for the spike.

**Tech Stack:** Bun, TypeScript, `bun:sqlite` (via the BE), `Bun.serve` for HTTP, `bun test`. GUI shell (deferred): **Tauri v2** leading candidate, native **SwiftUI** alternative. **Electron is explicitly forbidden.**

---

## Non-Negotiables

1. **No Electron. Ever.** GUI shell is Tauri v2 (Rust + OS system webview) or native SwiftUI. Decision deferred until after the API is proven; nothing in Phases 1–4 depends on it.
2. **BE is not modified for the spike.** The GUI repo composes the published `@allpepper/task-orchestrator` package. If a BE change ever becomes necessary it is a separate, explicit decision.
   - **AMENDMENT (2026-05-19, post-spike — that explicit decision is now made; see P2.0):** Phase 1 (the spike) is complete and validated under this constraint. P2 recon falsified the premise that the BE exposes composable execute-loop policy: `get-next-task`/`advance`/`block` are MCP-registration closures (`server.tool(...)`), with selection SQL, transition orchestration, `checkFeatureSideEffects`, and block validation **inline and uncallable**. Reusing them as the architecture requires ("policy lives in the BE; the GUI MUST NOT reimplement it") is therefore impossible without a BE change — *including* a "read-only P2.a", because `tasks/next` is **selection policy**, not a read. **Decision: a scoped, deliberate BE change is now in scope for P2** (no longer a spike; the non-negotiable governed the spike). Option 1 (reimplement policy in the GUI repo) is **ruled out** — it recreates exactly the divergence this project exists to kill.
3. **MCP is not deleted.** It remains in the BE. We stop *using* it from skills; we do not remove it.
4. **The server stays independently runnable.** `bun run src/server/main.ts` works headless. A future desktop shell *supervises* this process as a child; it never absorbs server startup.
5. **Success is measured by an agent round-trip, not an HTTP 200.** See Success Criteria.

## Locked Decisions

- **Repo role:** composition root, sibling to `task-orchestrator`. Depends on `@allpepper/task-orchestrator@^3.3.3` from npm (its published tarball ships `src/`, so deep imports like `@allpepper/task-orchestrator/src/repos/features` resolve — the TUI's `DirectAdapter` already does exactly this).
- **Atomicity (revised — verified 2026-05-18, single-txn premise FALSIFIED):** the BE exports `transaction<T>(fn)` but its transaction discipline is **inconsistent** — `repos/features.ts`/`projects.ts`/`templates.ts` use the nestable `transaction()` helper, but `repos/tasks.ts` (`createTask`/`updateTask`/`deleteTask`, lines 141/239/351) and `repos/sections.ts` (lines 363/411/490) use raw `db.run('BEGIN TRANSACTION')`, which throws `cannot start a transaction within a transaction` inside any open txn/savepoint. `composeStory` must call `createTask`, so a single outer `transaction()` around the whole macro is **impossible without a BE change**. **Decision (Option 1, confirmed 2026-05-18): validate-before-write.** All input/template/section/dependency validation is pure and read-only (Phase A); NO entity is created until every check passes. Thus every user-input/validation failure is atomic *by construction* (zero rows written). Only Phase B (writes, reached solely when Phase A fully passes) can fail on an unexpected internal BE fault — handled by best-effort compensating `deleteFeature(id,{cascade:true})` + an internal-error result. True ACID across the write-phase is explicitly **deferred** to the BE-transaction-consistency follow-up. Zero BE change.
- **DB location:** GUI sets `TASK_ORCHESTRATOR_HOME` to `~/Library/Application Support/Task Orchestrator/` (macOS) before importing the BE. `TASK_ORCHESTRATOR_HOME` remains an honored override for dev/tests/CI.
- **Adopt-on-startup (non-destructive):** if the new home has no `tasks.db` and legacy `~/.task-orchestrator/tasks.db` exists, **copy** it (do not move, do not delete the original) and log the adoption. One-time, idempotent.
- **No graph in v1.** `knowledgeClaims` / atoms / molecules / changelog are out of the first macro endpoint. They are the least-stable, highest-failure-surface subsystem and are conditional even in the current skill. Graph composition is a later, separate endpoint.
- **Skills become thin.** They state endpoint location, JSON shape, required fields, and when to use the macro vs primitive-repair endpoints. They reference a generated API spec, not hand-written choreography.

## Resolved Decisions (confirmed 2026-05-18)

1. **Template selection (revised — Option A, confirmed 2026-05-18):** the BE ships **zero** templates (verified: no migration `INSERT`, fresh `listTemplates → []`). Templates are user-created runtime data. So the **GUI repo owns and idempotently ensures canonical default templates** (Task 1.2b) via BE `createTemplate`/`addTemplateSection` — **no BE change**. macro accepts optional `templateIds` (`{feature?,task?}`); if omitted, resolve the **GUI-ensured default** for that `targetEntityType`, identified by the reserved tag `gui:default` (+ stable reserved name), NOT by `isBuiltIn`. An explicit `templateId` may be any template but **must be enabled and target the matching entity type** (else `BAD_TEMPLATE` 422). The 200 response returns `templateIdsUsed`. Decisions 2 & 3 (unknown/required-section 422s) depend on a template existing — Option A guarantees one always does.
2. **Unknown section keys:** **strict 422.** Reject the whole request, roll back everything, and return both the offending `unknownSectionKeys` and the `allowedSectionTitles` for that entity. No accept-and-warn (that would reintroduce slop).
3. **Required vs optional sections:** missing/blank **required** section content → **422** (`MISSING_REQUIRED_SECTION`); whitespace-only counts as missing. Missing **optional** sections are allowed and returned in `sectionsLeftEmpty`.
4. **Dependency semantics (locked now):** `{ fromTaskIndex: A, toTaskIndex: B, type: "BLOCKS" }` means **task A blocks task B**, i.e. A's id is appended to B's `blocked_by`. There is **no deps repo** in the BE — `task-orchestrator/src/tools/manage-dependency.ts:103` mutates the blocking fields directly. Task 1.3 only pins the exact field-write call/idempotency, not the semantics.
5. **Env-set mechanism:** runtime uses a first-imported side-effect module `src/boot/home.ts`; tests also keep a `bunfig.toml` test preload. A test must assert (via `getActiveDbPath()`) that the active DB path is under the intended home, because `task-orchestrator/src/db/client.ts:23` opens the DB at module load.
6. **Two-phase seam contract (discovered Task 1.1):** the BE has no auto-migration. The seam is *phase 1* — set `TASK_ORCHESTRATOR_HOME` (pure, no BE import: `src/boot/home.ts` for runtime, the preload's first lines for tests) — then *phase 2*, after the env is set: `runMigrations()` then `initConfig()` (imports the BE; this is when `db/client` opens the DB at the correct path). Tests do phase 2 in `tests/setup.ts`. Runtime uses `src/server/main.ts` as a tiny boot launcher, then dynamically imports `src/server/runtime.ts` after `boot/home` has completed; `runtime.ts` owns the BE imports and phase 2. No BE change.

## Risks & Mitigations

| Risk | Why it matters | Mitigation |
|---|---|---|
| **Env footgun** | `db/client.ts` runs `db = openDatabase()` at module load, resolving the path from `TASK_ORCHESTRATOR_HOME` *at import time*. Any BE import before the env is set opens the wrong DB. | `src/server/main.ts` statically imports only `src/boot/home.ts`, asserts the boot sentinel, then dynamically imports `src/server/runtime.ts`, whose static BE imports run only after the env is ready. Tests preload `tests/setup.ts` before any test BE import. Task 1.1 proves the active DB path with a test. |
| **Template resolution is the real complexity** | The macro's hard part is resolve template → apply → map provided section bodies by title → fill, with required-section validation — not the HTTP plumbing. A spike that hardcodes section names validates nothing. | Task 1.4 implements and tests resolution against the *actual built-in templates* in a temp DB. This is the spike's core acceptance, not an afterthought. |
| **Dependency model mismatch** | Skill uses `manage_dependency`; repo layer stores blocking as JSON fields. | Task 1.3 reads `src/tools/manage-dependency.ts` and pins the exact repo-level mechanism before wiring deps. |
| **Silent data orphaning** | Changing the default DB path hides existing users' projects. | Non-destructive copy adopt-on-startup (Locked Decisions). |
| **Deep-import breakage on BE upgrade** | We import internal `src/` paths of the BE. | Pin `^3.3.3`; Task 1.1 smoke test + first-party-scoped `bun run typecheck` (`src/`+`tests/` typechecked) fail loudly if the import surface moves. |
| **BE ships strict-incompatible raw `.ts`** | Deep-importing the BE pulls its own pre-existing strict-mode defects into our stricter program; `tsc` can't `skipLibCheck` imported `.ts`. | **Quarantine, don't weaken:** `bun run typecheck` gates on first-party (`src/`/`tests/`) diagnostics only and exits 0 if the only errors are `@allpepper/task-orchestrator` source; `bun run typecheck:full` is raw `tsc` and stays red until fixed upstream. No `node_modules` patching, no relaxing `noUncheckedIndexedAccess`, no BE changes during the spike. See Deferred Follow-ups. |

---

## Phase 1 — Spike: one coarse endpoint, proven by an agent

**Outcome:** `POST /agent/stories:plan` creates a feature + N tasks + their template sections + dependencies through a validated macro call, and a throwaway skill lets an agent plan a real 3-task story in ≤3 calls. User-input failures are rejected before any write; unexpected write-phase faults use best-effort compensation until the BE transaction follow-up lands.

### Endpoint contract

```
POST /agent/stories:plan
Content-Type: application/json

{
  "projectId": "<uuid>",
  "templateIds": { "feature": "<uuid?>", "task": "<uuid?>" },   // optional
  "story": {
    "name": "Payment failure notifications",
    "summary": "...",
    "priority": "HIGH",
    "sections": { "Problem": "...", "Implementation Plan": "..." }
  },
  "tasks": [
    {
      "title": "Add notification handler",
      "summary": "...",
      "priority": "HIGH",
      "complexity": 4,
      "sections": { "Implementation Plan": "...", "Verification": "..." }
    }
  ],
  "dependencies": [
    { "fromTaskIndex": 0, "toTaskIndex": 1, "type": "BLOCKS" }
  ]
}

200 -> { "success": true, "data": {
          "feature": {...}, "tasks": [...],
          "templateIdsUsed": { "feature": "<uuid>", "task": "<uuid>" },
          "sectionsLeftEmpty": { "feature": ["Risks"], "task": { "0": [] } } } }
422 -> { "success": false, "code":
          "UNKNOWN_SECTION|MISSING_REQUIRED_SECTION|MISSING_FIELD|BAD_TEMPLATE|INVALID_DEPENDENCY",
         "error": "...",
         "details": { "entity": "feature|task", "taskIndex": 1,
           "unknownSectionKeys": [...], "allowedSectionTitles": [...],
           "missingRequiredSections": [...] } }     // nothing persisted (rollback)
500 -> { "success": false, "error": "..." }          // unexpected fault; best-effort compensated
```

### Task 1.1: Walking skeleton — composition seam + env boot

**Files:**
- Create: `task-orchestrator-gui/src/boot/home.ts`
- Create: `task-orchestrator-gui/tests/setup.ts`
- Create: `task-orchestrator-gui/bunfig.toml`
- Test: `task-orchestrator-gui/tests/seam.test.ts`

**Step 1 — Write the failing test** (`tests/seam.test.ts`): in a fresh `mkdtemp` dir set as `TASK_ORCHESTRATOR_HOME` via the preload, import `getActiveDbPath` + `transaction` + `createProject` from the BE; **assert `getActiveDbPath()` is under the temp home** (proves boot set the env before `db/client.ts:23` opened the DB); create a project inside `transaction(...)`, assert `success` and that the DB file exists under the temp home.

**Step 2 — Run, expect FAIL:** `cd task-orchestrator-gui && bun install && bun test tests/seam.test.ts` → fails (modules/boot absent).

**Step 3 — Implement:** `src/boot/home.ts` resolves app home (honor `TASK_ORCHESTRATOR_HOME`, else macOS Application Support path), `mkdirSync` it, non-destructive legacy copy, `process.env.TASK_ORCHESTRATOR_HOME = home`. It stays **pure** (no `@allpepper/task-orchestrator` import) so the env-ordering unit is import-safe. `tests/setup.ts` (preload) sets a per-run temp home **and then**, in this order, imports and calls `runMigrations()` then `initConfig()` from the BE — the BE does **not** auto-migrate on import, and a fresh SQLite home has no schema; this mirrors the BE's own `src/test-setup.ts`. Setting env strictly before the first BE import is preserved (preload runs before test files; within the preload, env is set before the migrate import). `bunfig.toml` → `[test] preload = ["./tests/setup.ts"]`.

**Step 4 — Run, expect PASS.**

**Step 5 — Commit:** `feat: composition seam + env boot with non-destructive legacy adopt`

### Task 1.2: Template resolution helper

**Files:** Create `src/compose/templates.ts`; Test `tests/compose/templates.test.ts`

TDD: given `targetEntityType` + optional `templateId`, return the resolved template with its section definitions (using BE `listTemplates`/`getTemplate`). Tests cover: explicit id, default-pick, typed failures. **Status: implemented (`ce4d344`).** The explicit-id + typed-failure paths are final. Under Option A the *default-pick identification* changes from `isBuiltIn` to the `gui:default` tag convention — that reconciliation is finalized in Task 1.2b.

### Task 1.2b: Ensure canonical default templates (GUI-owned, idempotent)

**Files:** Create `src/compose/ensure-defaults.ts`; modify `src/compose/templates.ts` (default-pick → `gui:default` tag); Test `tests/compose/ensure-defaults.test.ts`

The BE seeds no templates, so the composition layer must guarantee a default Story (FEATURE) and Task (TASK) template exist. TDD:

- `ensureDefaultTemplates()` idempotently ensures the two templates below exist, via BE `createTemplate` + `addTemplateSection` (read their exact param shapes from `@allpepper/task-orchestrator/src/repos/templates.ts`; **no BE edits**). Idempotency key: a template is "present" if an enabled template with the reserved name AND tag `gui:default` for that `targetEntityType` already exists — then do nothing (no duplicate, no section churn). Safe to call on every server boot and in tests. Wrap the create+sections in `transaction()` so a half-built template can't persist.
- Reconcile `src/compose/templates.ts` default-pick: select the enabled template whose tags include `gui:default` for the entity type (drop the `isBuiltIn:true` filter). Explicit-id path unchanged.
- Canonical content (`contentFormat` = `PLAIN_TEXT`; plain-text only, per the existing orchestrator skill convention; `usageDescription` = one concise sentence the implementer writes):

  **Story template** — reserved name `GUI Default — Story`, tag `gui:default`:
  | ordinal | title | required |
  |---|---|---|
  | 1 | Problem | yes |
  | 2 | Implementation Plan | yes |
  | 3 | Context Files | no |

  **Task template** — reserved name `GUI Default — Task`, tag `gui:default`:
  | ordinal | title | required |
  |---|---|---|
  | 1 | Implementation Plan | yes |
  | 2 | Context Files | yes |
  | 3 | Verification | yes |
  | 4 | Dependencies and Constraints | no |
  | 5 | Recommended Agent | no |

- Tests (real migrated temp DB, no mocks): first call creates both templates with exactly these ordered sections + `isRequired` flags; second call is a no-op (same template ids, same section count — assert idempotency); after ensure, Task 1.2's `resolveTemplate` with no `templateId` returns the `gui:default` template for FEATURE and for TASK. YAGNI: no versioning/migration/upgrade of existing templates — presence-only.

**Commit:** `feat: GUI-owned canonical default templates + resolver reconciliation`

### Task 1.3: Dependency field-write helper

**Files:** Create `src/compose/deps.ts`; Test `tests/compose/deps.test.ts`

Semantics are already locked (A blocks B → A id appended to B's `blocked_by`). Read `@allpepper/task-orchestrator/src/tools/manage-dependency.ts:103` to pin the **exact** field-write (how `blocked_by` JSON is read/merged/written, idempotency on duplicate, version handling). Implement `src/compose/deps.ts` mirroring that write. Test: A blocks B → B.blockedBy contains A; applying twice is idempotent; runs correctly inside an open `transaction`. Commit.

### Task 1.4: `composeStory` — the core validate-before-write macro

**Files:** Create `src/compose/story.ts`; Test `tests/compose/story.test.ts`

TDD against a temp DB. `composeStory` does NOT itself ensure default templates (server startup does — Task 1.5); its tests arrange by calling `ensureDefaultTemplates()` (Task 1.2b) before composing. **Validate-before-write** (per the revised Atomicity decision) — two phases:

**Phase A — pure validation, ZERO writes:**
- resolve feature+task templates via Task 1.2 `resolveTemplate` (finds the `gui:default` template when no `templateIds` given); explicit `templateIds` must be enabled and match the entity type → else `BAD_TEMPLATE`; collect `templateIdsUsed`. `resolveTemplate` returns the template's section defs (titles + `isRequired`) read-only, so all section validation is possible here with no `applyTemplate`.
- required input fields present with the expected runtime types (projectId; story.name/summary/priority; each task.title/summary/priority/complexity; section maps) and priority exactly `HIGH|MEDIUM|LOW` → else `MISSING_FIELD`
- for the feature AND every task: unknown provided section title (not in that entity's resolved template) → `UNKNOWN_SECTION` (details: `entity`, `taskIndex`, `unknownSectionKeys`, `allowedSectionTitles`); missing/whitespace-only **required** section → `MISSING_REQUIRED_SECTION`; missing optional → recorded for `sectionsLeftEmpty`
- every `dependencies[]` entry structurally valid: each entry is an object; `fromTaskIndex`/`toTaskIndex` in range; `from != to`; `type === 'BLOCKS'` → else `INVALID_DEPENDENCY`
- if ANY Phase-A check fails: return the typed failure immediately. **Nothing was written — atomic by construction.**

**Phase B — writes, only if Phase A fully passed:** `createFeature` (requires `priority`) → `applyTemplate` → fill feature sections by title via `updateSectionText` → per task `createTask` (requires `priority` + `complexity`) + `applyTemplate` + fill → wire `dependencies` via Task 1.3 `addBlockedBy` (`addBlockedBy` returns typed failure and never throws — on its failure, trigger compensation). Phase B reaching a failure means an *unexpected internal BE fault* (not user input): best-effort `deleteFeature(createdFeatureId,{cascade:true})` to compensate, then return an internal-error result. Do NOT wrap Phase B in one outer `transaction()` (impossible — `createTask` raw-BEGIN).

Result shape: `{success:true,data:{feature,tasks,templateIdsUsed,sectionsLeftEmpty}}` | `{success:false,code:'BAD_TEMPLATE'|'MISSING_FIELD'|'INVALID_DEPENDENCY'|'UNKNOWN_SECTION'|'MISSING_REQUIRED_SECTION'|'INTERNAL',error,details?}`. `INVALID_DEPENDENCY` = structurally bad `dependencies[]` (non-object entry, wrong `type`, out-of-range/non-integer index, `from===to`); `MISSING_FIELD` covers absent or wrong-typed required input, including invalid priority enum values. Task 1.5 maps all of `BAD_TEMPLATE|MISSING_FIELD|INVALID_DEPENDENCY|UNKNOWN_SECTION|MISSING_REQUIRED_SECTION` → 422, `INTERNAL` → 500. **Phase A lives in its own write-symbol-free module** (`src/compose/validate-story.ts`) that imports only the read-only `resolveTemplate` + pure types/constants — never the BE write fns — so "Phase A cannot write" is a structural fact, not a comment. `composeStory` (Phase B) consumes its plan/typed-failure.

Tests (real migrated temp DB, no mocks; arrange `ensureDefaultTemplates()` + a real `createProject`; scope assertions to created ids/unique names): happy path returns `feature`+`tasks`+`templateIdsUsed`+`sectionsLeftEmpty` and re-fetch via BE proves sections written + dependency landed; unknown section in task index 1 → `UNKNOWN_SECTION` **and the feature/tasks do not exist afterward** (Phase A ⇒ zero writes); missing/whitespace required feature section → `MISSING_REQUIRED_SECTION` + zero writes; disabled/wrong-target explicit templateId → `BAD_TEMPLATE` + zero writes; `sectionsLeftEmpty` lists unsupplied optional sections. Commit per green test.

### Task 1.5: HTTP route

**Files:** Create `src/server/http.ts`, `src/server/main.ts`, `src/server/runtime.ts`; Test `tests/server/http.test.ts`

`Bun.serve` with `POST /agent/stories:plan` → validate body → `composeStory` → 200/422/500 per contract. `GET /healthz` → `{ ok: true }`. `main.ts` is a tiny launcher: it imports `../boot/home` **first** (phase 1), checks the boot sentinel, then dynamically imports `runtime.ts`. `runtime.ts` imports the BE, runs `runMigrations()` + `initConfig()` (phase 2, per Resolved Decision 6), then `ensureDefaultTemplates()` (Task 1.2b — idempotent; guarantees the macro always has a template on any DB), then starts the server and prints the bound URL. Test boots the server on an ephemeral port and asserts the contract incl. the 422 rollback path. Commit.

### Task 1.6: Throwaway agent skill + acceptance

**Files:** Create `skills/orchestrator-planning-v2/SKILL.md` (thin: endpoint, JSON shape, required fields, "use the macro, do not create entities individually")

**Acceptance (the real success test):** start the server (startup auto-ensures the `gui:default` templates, so the agent does **no** template setup). Give an agent only the thin skill, ask it to plan a real 3-task story. Assert: **≤3 calls total** (resolve project → plan story → verify), and the resulting feature/tasks/sections are equivalent to what the MCP `apply_template`+`manage_sections` path produces. Record the call count and a transcript snippet in `docs/plans/2026-05-18-spike-results.md`. Commit.

**Phase 1 gate:** if the agent plans the story in ≤3 calls with correct sectioned entities and clean rollback on failure, the direction is validated → expand Phases 2+.

---

## Phase 2+ (sketch — expand only after Phase 1 review)

- **P2 — Endpoint set.** Phase 1 reviewed & validated 2026-05-19; P2 split into slices:
  - **P2.0 — BE service extraction (PREREQUISITE, locked 2026-05-19; in the `task-orchestrator` repo).** *Finding:* the BE does not expose composable services for execute-loop policy — selection + lifecycle orchestration are trapped inside MCP tool closures. *Decision:* extract them upstream so MCP **and** the new HTTP API compose one implementation; MCP demoted to a thin adapter (consistent with the project thesis). **Not bundled** with the deferred BE-transaction refactor unless that proves truly mechanical and local. Sequence:
    1. **BE service extraction (`task-orchestrator`):**
       - Extract `get-next-task` selection into a callable service (`getNextTask(params): Result<Task|null>`).
       - Extract lifecycle orchestration into callable services (`start`/`complete`/`block`/`unblock`, or a generic `advance` path) — moving `checkFeatureSideEffects` + `autoUnblock` + version-check with them.
       - Add `findProjectByExactName(name): Result<Project|null>` (+ ambiguity candidates) upstream — exact-name lookup isn't major policy, but added here for consistency since the BE is being touched.
       - Rewrite MCP `get-next-task.ts`/`advance.ts`/`block.ts` as **thin adapters** over the services.
       - BE tests prove MCP-equivalent behavior still holds (existing tool tests stay green + new service-level tests).
       - Version bump; GUI consumes via npm publish **or** local link (logistics decided in the dependency-bump task).
    2. **GUI dependency bump (`task-orchestrator-gui`):** update `@allpepper/task-orchestrator` dep + lock; re-verify the typecheck quarantine (the 3 known BE diagnostics may shift) and the boot seam.
    3. **P2.a** then composes the new services (below). No reimplemented selection/lifecycle policy in the GUI repo — context bundle still uses `repos/*` for read aggregation only.
  - **P2.a — Agent execute loop (depends on P2.0):** `GET /agent/projects/resolve`, `GET /agent/tasks/next`, `GET /agent/tasks/:id/context`, `POST /agent/tasks/:id/{start,complete,block}`. Closes the discover→execute loop end-to-end (the Phase 1 macro only covers *plan*). Independently shippable; lets P3 skill cutover start against a real read/execute path.
    - **Locked decision (2026-05-19): tools-first layering.** Domain policy — task selection, lifecycle transitions, terminal-state guards, dependency behavior, status/version semantics — lives where it already lives (BE). The GUI repo MUST NOT quietly reimplement it.
      - `GET /agent/tasks/next` → compose BE selection tool/service (`get-next-task`), normalize response for HTTP.
      - lifecycle (`start`/`complete`/`block`, `advance`) → compose BE lifecycle tool/service (`advance`/`block`/`unblock`/`terminate`, `workflow`, `status-validator`), normalize response.
      - `GET /agent/tasks/:id/context` → use `repos/*` to build a read bundle (aggregation/presentation, not domain policy).
      - Drop below `tools/*` only if a tool is unusably MCP-shaped or mixes transport concerns too deeply; document each such exception inline.
    - First implementation step of P2.a task 1: read the actual return shapes of `get-next-task` / `advance` (et al.) to design the HTTP response envelope — a design input, not a decision gate.
    - **Contract clarifications (locked 2026-05-19):**
      - "Nothing to do" is a branchable **200 success**, never 404/422: `data: { task: null, reason: "NO_READY_TASK" }`.
      - Illegal lifecycle transitions are **422 typed domain failures**, distinct from malformed-input 422s. Codes: `ILLEGAL_TRANSITION`, `TASK_TERMINAL`, `TASK_BLOCKED`, and `NOT_FOUND` when operating on a missing task id (BE treats it as a client/domain error).
      - `GET /agent/projects/resolve?name=…` is **exact-match** (no fuzzy — fuzzy would force ambiguity handling immediately). Exact single match → 200 `{ project }`; no match → **200** `{ project: null, reason: "NOT_FOUND" }` (agent self-correction expected); ambiguous → **422** `AMBIGUOUS_PROJECT` with `candidates`.
      - Note: `NOT_FOUND` is intentionally position-overloaded, not colliding — a `data.reason` string in resolve's 200 success envelope vs a `failure.code` in a lifecycle 422 envelope.
      - `http.ts` owns **only** JSON/path/query structural validation; per-endpoint adapter fns map BE tool/repo domain failures into the shared envelope.
      - P2.a does **not** inherit Phase 1 compensation language: reads and single BE lifecycle transitions are scoped differently (no multi-write macro, no validate-before-write/compensation).
    - **`GET /agent/tasks/:id/context` bundle (locked 2026-05-19):**
      - `task`: id, title, summary, priority, complexity, status, **section contents**, and `version` (informational/observability only — never required as an agent echo-back).
      - `feature`: id, name, summary, **and feature section contents** (full story-level context in one call — accepted payload tradeoff).
      - `project`: identity only `{ id, name }` (helps logs/summaries; **no** project sections).
      - `blockedBy` / `blocks`: entries of `{ id, title, status }` (not bare ids), A-blocks-B per locked dependency semantics.
      - **Siblings excluded by default** (YAGNI). Future opt-in via `?include=siblings` or a P2.b extension only if agents make ordering mistakes.
      - Version handling is **server-side**: lifecycle endpoints fetch the current task and pass the right version to the BE path internally; stale/invalid transitions → typed 422 failures. The skill never manages optimistic concurrency.
    - **P2.a testing & task breakdown (locked 2026-05-19):**
      - Test discipline = Phase 1's *principles* (real migrated temp DB, no mocks, unique-id-scoped assertions, an out-of-process gate) — **not** "every endpoint gets out-of-process acceptance." Split:
        - per-route **contract tests through `buildFetchHandler()`** (fast, in-process);
        - **one** focused out-of-process smoke that `main.ts` still boots;
        - **one** real out-of-process **execute-loop acceptance**: resolve → next → context → start → complete.
      - Tasks (TDD, one commit per green task, ~4-file scope, solely-user-authored, routing slots into existing `http.ts` — no new server scaffolding):
        - **2.1 — BE recon + adapter contracts + tests** (reviewable artifact, not just investigation): read actual `get-next-task`/`advance`/`block`/`unblock`/`terminate` return + input shapes; define the shared "BE result → P2.a envelope" adapter; **pin the lifecycle request bodies here** — `start` bodyless, `complete` body per BE tool/return shape, `block` explicit (needs at least a `reason`, finalized against the BE tool contract — `POST /block` must not ship underspecified).
        - **2.2 — `GET /agent/projects/resolve`** (exact-match; 200 match / 200 `{project:null,NOT_FOUND}` / 422 `AMBIGUOUS_PROJECT`).
        - **2.3 — `GET /agent/tasks/next`** (compose `get-next-task`; 200 task or 200 `{task:null,NO_READY_TASK}`).
        - **2.4 — `GET /agent/tasks/:id/context`** (repos read bundle per the locked shape above).
        - **2.5 — `POST /agent/tasks/:id/{start,complete,block}`** (compose lifecycle tool; server-side version; typed 422 `ILLEGAL_TRANSITION`/`TASK_TERMINAL`/`TASK_BLOCKED`/`NOT_FOUND`).
        - **2.6 — thin execute skill + the single out-of-process agent-loop gate** + spike-results note.
  - **P2.b — Authoring endpoints (DEFERRED):** `POST /agent/projects`, `POST /agent/tasks:plan`. More authoring macros in the Phase-1 `stories:plan` mold; not needed to close the execute loop. Expand after P2.a proven.
  - **P2.c — Spec generation (DEFERRED):** generate `openapi.json` + `docs/agent-api.md` from route definitions; skills reference the generated spec instead of hand-stated JSON shapes. Until this lands, P2.a/P3 skills carry brief inline JSON shapes (small, temporary duplication — accepted).
- **P3 — Skill cutover:** rewrite `orchestrator-discovery/planning/execution` as thin API skills; retire MCP-choreography skills. MCP server untouched in BE.
- **P4 — Primitive tier + lifecycle:** lift the `DataAdapter` interface (today in the TUI repo, implemented as `DirectAdapter`/`McpHttpAdapter`) into this repo as the fine-grained tier behind the same HTTP server, for the future GUI's interactive edits. Add a `tasks` CLI wrapper (the TUI repo already ships a `tasks` bin to learn from).
- **P5 — GUI shell:** decide Tauri v2 vs SwiftUI. Thin client over the local HTTP API. Desktop app supervises the server child process. **Not Electron.**
- **P6 — Remote/sync (future, not scoped):** the HTTP boundary + app-managed DB make a remote-hosted variant a config swap, not a rewrite.

## Deferred Follow-ups (tracked, not in Phase 1 scope)

- **BE strict-mode type debt — fix upstream in `task-orchestrator` (your own package), not here.** Surfaced once `tests/**/*` was added to `tsc`. Quarantined for the spike (see Risks). Fix when convenient, then drop the quarantine and make `typecheck` == `typecheck:full`:
  - `task-orchestrator/src/db/migrate.ts:61` — `TS2345` argument `string | undefined` vs `string` (unchecked regex/array index).
  - `task-orchestrator/src/db/migrate.ts:190` — `TS2345` `Migration | undefined` vs `Migration` (unchecked array access).
  - `task-orchestrator/src/storage-paths.ts:66` — `TS2559` `ProcessEnv` has no overlap with `StoragePathEnv`.
  - Acceptance: after the upstream fix + version bump, `bun run typecheck:full` is green and the first-party gate can be retired.

- **BE transaction inconsistency — fix upstream in `task-orchestrator`, then collapse `composeStory` to one real transaction.** Verified 2026-05-18: `repos/tasks.ts` (`createTask`/`updateTask`/`deleteTask`, lines 141/239/351) and `repos/sections.ts` (363/411/490) use raw `db.run('BEGIN TRANSACTION')` instead of the exported nestable `transaction()` helper, so they cannot run inside an outer transaction (`cannot start a transaction within a transaction`). This is why Phase 1 uses validate-before-write instead of one ACID macro transaction. Fix: replace those raw-BEGIN sites with the `transaction()` helper (mechanical, ~6 sites, your own package). Acceptance: after the fix, `composeStory`'s Phase B can be wrapped in a single `transaction()` for true write-phase ACID and the best-effort compensating-delete path can be removed.
  - Interim test decision: the best-effort `deleteFeature(cascade)` compensation branch is intentionally not covered by a no-mock test after runtime input validation moved invalid priorities into Phase A. There is no clean real-BE trigger that creates a partial feature/task subtree and then deterministically fails a later write; this path is temporary and should be retired by the BE transaction fix above rather than preserved with a brittle test hook.

## Success Criteria

1. Agent plans a real 3-task story via the thin skill in **≤3 calls** (was ~50+).
2. Resulting entities + template sections are equivalent to the MCP path's output.
3. Any validation failure (bad template / missing or wrong-typed field / invalid priority / unknown or missing-required section / bad dependency) yields zero partial entities — atomic by construction via validate-before-write (true write-phase ACID deferred to the BE-transaction-consistency follow-up).
4. `bun test` green; `bun run src/server/main.ts` serves headless with no BE changes.
5. Existing `~/.task-orchestrator` data is adopted non-destructively on first run.

## Review Checklist

- [ ] Architecture (compose BE, no BE changes, MCP stays) agreed
- [ ] No-Electron / Tauri-or-SwiftUI / GUI-deferred agreed
- [ ] Open Decisions 1–5 answered
- [ ] Phase 1 scope (story+tasks+sections+deps, no graph) is the right tonight target
- [ ] Success Criteria are the right bar
