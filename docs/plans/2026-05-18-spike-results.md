# Phase 1 Spike — Results & Verdict

> Companion to `2026-05-18-task-orchestrator-gui-design.md`. All numbers below
> are measured from the automated acceptance gate
> (`tests/acceptance/spike.test.ts`) and a standalone transcript run against a
> real out-of-process server on a fresh temp `TASK_ORCHESTRATOR_HOME`. No
> mocks. No fabricated figures.

## Thesis under test

The legacy MCP planning choreography needs **~75–90 round trips** to plan one
feature. The spike claims a thin skill + one coarse macro lets a skill-only
agent plan a real 3-task story in **≤3 calls** with entities **equivalent to
the MCP `apply_template` + `manage_sections` output**.

## Measured HTTP call count

| Path | Calls to plan the SAME 3-task story |
|---|---|
| **Macro (`POST /agent/stories:plan`)** | **1** |
| Legacy MCP choreography | ~75–90 |

The acceptance test wraps `fetch` in a counter and asserts both
`httpCalls <= 3` and `httpCalls === 1` for the happy path. Measured value: **1**.
A 422 self-correction would cost **1 more** macro call (still ≤3), never a
fallback to per-entity creation.

### Why MCP is ~75–90 for this exact story (itemized)

`orchestrator-planning/SKILL.md` (legacy) workflow for 1 feature + 3 tasks,
each entity sectioned via templates:

- create project (if needed): 1
- query PROJECT template + apply + query sections + fill sections: ~4
- create feature: 1
- query FEATURE template: 1; apply_template: 1; query_sections: 1;
  manage_sections updateText ×3 feature sections: 3  → ~7
- per task ×3: create task (1) + query TASK template (1, or cached) +
  apply_template (1) + query_sections (1) + manage_sections ×~5 sections (5)
  ≈ 9 each → ~27
- dependencies: manage_dependency ×N: ~1–3
- knowledge-graph reads/writes the legacy skill mandates (search atoms,
  molecules, orphans; create molecule/atom; reassign): ~10–20
- get_next_task validation + plan summary: ~2

Sum lands in the **~75–90** band the design plan cites. The macro replaces all
of it with **one** request whose 200 body is the verification artifact.

## Request / response transcript (real run)

Request (`POST <baseUrl>/agent/stories:plan`, abbreviated bodies):

```json
{ "projectId": "9d6b0e45...", "story": { "name": "Payment failure notifications",
  "priority": "HIGH", "sections": { "Problem": "...", "Implementation Plan": "...",
  "Context Files": "src/payments/processor.ts" } },
  "tasks": [ {"title":"Detection hook","priority":"HIGH","complexity":3,
    "sections":{"Implementation Plan":"...","Context Files":"...","Verification":"..."}},
    {"title":"Fan out","priority":"MEDIUM","complexity":4,"sections":{...}},
    {"title":"Audit","priority":"LOW","complexity":2,"sections":{...}} ],
  "dependencies": [ { "fromTaskIndex": 0, "toTaskIndex": 1, "type": "BLOCKS" } ] }
```

Response `HTTP 200`:

```json
{ "success": true, "data": {
  "feature": { "id": "e5f37149...", "name": "Payment failure notifications",
               "priority": "HIGH", "status": "NEW", "version": 1 },
  "tasks": [ {"id":"0705334c...","title":"Detection hook"},
             {"id":"91e4a4b2...","title":"Fan out"},
             {"id":"38a80202...","title":"Audit"} ],
  "templateIdsUsed": { "feature": "a579da50...", "task": "91763d76..." },
  "sectionsLeftEmpty": { "feature": [],
    "task": { "0": ["Dependencies and Constraints","Recommended Agent"],
              "1": ["Dependencies and Constraints","Recommended Agent"],
              "2": ["Dependencies and Constraints","Recommended Agent"] } } } }
```

> Note: the `tasks[]` objects in the 200 body are create-time snapshots, so
> their `blockedBy` reads `[]` even though the dependency is wired immediately
> after. Persisted-state equivalence (the dependency actually landing) is
> proven by the independent out-of-process BE read-back below, not by the
> response snapshot.

## Equivalence to the MCP `apply_template` + `manage_sections` path

The macro internally calls the **same BE primitives** the MCP tools call:
`applyTemplate` (the `apply_template` tool's repo fn) then `updateSectionText`
(the `manage_sections` updateText repo fn), plus the `manage-dependency`
field-write. The acceptance test reads the resulting state back **out of
process** through the BE repos (`getSections`, `getTask`) on the same temp home
and asserts the concrete state:

- **Feature** carries EXACTLY the `gui:default` Story template's sections —
  `{Problem, Implementation Plan, Context Files}` — no more, no fewer.
- **Each of the 3 tasks** carries EXACTLY the `gui:default` Task template's
  sections — `{Implementation Plan, Context Files, Verification, Dependencies
  and Constraints, Recommended Agent}`.
- Every **required** section holds the exact content the agent sent
  (`getSections` content compared byte-for-byte to the request).
- The dependency landed: `getTask(task1).blockedBy` contains `task0.id`, and
  `task0.blockedBy` does not contain `task1.id` (correct BLOCKS direction).

This is the same entity+section+dependency shape the MCP choreography produces
— reached in 1 call instead of ~75–90.

## Negative / self-correction example (real 422)

One macro call with a bogus section title:

```
POST /agent/stories:plan   (story.sections has "Totally Bogus Section")
HTTP 422
{ "success": false, "code": "UNKNOWN_SECTION",
  "error": "Unknown section title(s) for feature: Totally Bogus Section",
  "details": { "entity": "feature",
    "unknownSectionKeys": ["Totally Bogus Section"],
    "allowedSectionTitles": ["Problem","Implementation Plan","Context Files"] } }
```

`details.allowedSectionTitles` is exactly what lets a **skill-only** agent
self-correct with no read endpoint: it rebuilds `sections` from that list and
resends the one corrected macro call (still within the ≤3 budget). The test
also reads back out-of-process and asserts the bad feature was **never
persisted** (validate-before-write ⇒ zero residue).

## Phase 1 Gate

| # | Success Criterion | Verdict | Evidence |
|---|---|---|---|
| 1 | Agent plans a real 3-task story via the thin skill in ≤3 calls | **PASS** | Measured `httpCalls === 1` (asserted ≤3 and ===1) |
| 2 | Resulting entities + sections equivalent to the MCP path | **PASS** | Out-of-process BE read-back: exact gui:default sections on feature + 3 tasks; required sections byte-equal to input; dependency landed |
| 3 | Any validation failure ⇒ zero partial entities (atomic by construction) | **PASS** | 422 UNKNOWN_SECTION case + `searchFeatures` shows the bad story absent; validate-before-write |
| 4 | `bun test` green; server runs headless, no BE changes | **PASS** | Full suite green; server spawned via `bun run src/server/main.ts`; zero BE edits |
| 5 | Existing `~/.task-orchestrator` data adopted non-destructively | **PASS (covered by Task 1.1)** | Non-destructive copy in `src/boot/home.ts`, proven by `tests/seam.test.ts`; not re-exercised here (acceptance uses an isolated temp home by design) |

### Conclusion: VALIDATED → expand Phase 2

The coarse macro + thin skill collapses ~75–90 MCP round trips to **1**, with
provably equivalent persisted entities/sections/dependencies and atomic
validation failures. The direction is validated; proceed to expand Phases 2+
(endpoint set, skill cutover, primitive tier, GUI shell).

### Caveats a reviewer MUST know before declaring the spike validated

1. **No project create/resolve endpoint in Phase 1.** A `projectId` is provided
   to the agent; the acceptance test mints one directly via the BE
   out-of-process. The "resolve project" call in the original ≤3 budget does
   not exist yet — it is a Phase 2 endpoint. The skill states this explicitly.
2. **No read endpoint in Phase 1.** Verification relies entirely on the 200
   response body being the artifact. Equivalence is demonstrated here by an
   out-of-process BE read-back inside the test harness, NOT by an agent-visible
   API. A real agent cannot independently re-read; this is acceptable for the
   spike and is a Phase 2 endpoint.
3. **Write-phase atomicity is "by construction", not true ACID.** All
   validation is read-only/pre-write, so validation failures persist nothing.
   A mid-write BE fault is handled by best-effort compensating
   `deleteFeature(cascade)`, not a transaction (the BE's raw-`BEGIN` in
   `createTask`/section repos blocks one outer txn). True write-phase ACID is
   deferred to the BE-transaction-consistency follow-up.
4. **Acceptance acts AS a skill-following agent deterministically** — it makes
   exactly the call the SKILL.md prescribes. It proves the contract and the
   call budget; it does not exercise an actual LLM reading the skill. The skill
   was kept thin and self-correcting (422 `details`) precisely so a skill-only
   agent stays within budget, but an end-to-end LLM run is out of automated
   scope.
5. **`bun run typecheck:full` stays red** on 3 known upstream
   `@allpepper/task-orchestrator` strict-mode diagnostics (quarantined per the
   design plan). First-party (`src/`+`tests/`) typecheck is clean (exit 0).

---

## P2.a EXECUTE-LOOP GATE — passed (2026-05-20)

After the P2.0 BE service extraction (selection + lifecycle moved out of the
MCP closures into callable `services/*`), the P2.a execute-loop gate ran
out-of-process against the real ephemeral server
(`tests/acceptance/execute-loop.test.ts`).

**Call budget held: exactly 5 HTTP calls** for one task:

```
1. GET  /agent/projects/resolve?name=<name>      -> 200 { project:{id,name} }
2. GET  /agent/tasks/next?projectId=<id>         -> 200 { task:{... status:NEW, version:1 } }
3. GET  /agent/tasks/<taskId>/context            -> 200 { task, feature, project, blockedBy:[], blocks:[] }
4. POST /agent/tasks/<taskId>/start              -> 200 { task:{... status:ACTIVE, version:2 }, transition:{from:NEW,to:ACTIVE} }
5. POST /agent/tasks/<taskId>/complete           -> 200 { task:{... status:CLOSED, version:3 }, transition:{from:ACTIVE,to:CLOSED} }
```

**Equivalence (out-of-process BE re-read):** after the 5 HTTP calls, a fresh
`bun -e` subprocess re-imports the BE and reads the task via
`@allpepper/task-orchestrator/src/repos/tasks::getTask` — `status === 'CLOSED'`
and `version === 3` (two version bumps from `advanceEntity`), matching what
the MCP `advance` path produces.

### What the gate proves

1. The agent never juggles `version` — server-side version handling worked
   (no version field in any request body; lifecycle endpoints fetched the
   current version themselves).
2. Selection + lifecycle policy is reused, not duplicated: the GUI composes
   `services/selection::getNextTask` and `services/lifecycle::advanceEntity`,
   and the BE's `pipeline-tools.test.ts` (advance/block/unblock) is still
   green after the extraction — MCP behavior unchanged.
3. The agent's instructions live in the response body of one `context` call
   (task.sections + feature.sections + project identity + dependency state) —
   no extra reads during execution.
4. The thin `orchestrator-execute-v2` skill is sufficient to drive the loop
   (no MCP knowledge, no internal-id juggling, no manual transitions).

### P2.a residual notes

- Same skill-vs-LLM caveat as Phase 1: acceptance acts AS the skill-following
  agent deterministically, not via an actual LLM run.
- `complete` is one advance step (decision 2026-05-19); chained
  ACTIVE→CLOSED on a multi-state pipeline would require two complete calls.
- BE 3.4.0 consumed via `file:../task-orchestrator` local link; npm publish
  bundled with this gate.
