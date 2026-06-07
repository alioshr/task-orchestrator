# Design — revert + terminate as HTTP-native gaps (v4)

**Date:** 2026-06-07 · **Scope:** task-orchestrator, branch `main`, TDD, commit-no-push.

## Context

`docs/deferred-mcp-tools.md` parked five inline MCP tools dropped in v4.0; `revert`
and `terminate` were flagged as the known-wanted pair. Investigation found that
last session's `moveEntity` (the human freeform `/ui/.../moveTo` path) already
covers the **bulk** of both:

- A human can already move any task/feature to **any** state — backward (revert)
  or to `WILL_NOT_IMPLEMENT` (terminate); the TUI binds `w → WILL_NOT_IMPLEMENT`,
  `N → NEW`, `a → ACTIVE`, `x → CLOSED` (`App.tsx` `QUICK_MOVE`).
- `moveEntity` runs the full **feature cascade** via `applyTransitionSideEffects`
  → `checkFeatureSideEffects` (all-tasks-WNI → feature WNI; all-terminal-with-a-
  CLOSED → feature auto-closed + dependents auto-unblocked). Landing on
  `EXIT_STATE` correctly **skips** auto-unblock, matching terminate's contract.

Rebuilding the dropped `terminateEntity`/`revertEntity` services wholesale would
mostly **duplicate** this. Only two genuine gaps remain.

## Decision

Build the gaps, not duplicates. Helpers already exist: `getPrevState`
(`src/config/index.ts`), `findAffectedDependents` (`src/services/pipeline-helpers.ts`).

**Non-goals (stay dropped):** `manage-dependency`, `sync`, `query-container`
graph-context; dedicated `/agent/*` revert/terminate endpoints (no agent consumer
asking — trivial to add later); a standalone `terminateEntity` service (the
cascade already lives in `moveEntity`).

## Gap 1 — pipeline-aware revert ("step back one")

The fixed `a/x/w/N` keys can't express "back one state" for a **configured longer
pipeline** (catalog allows `NEW→ACTIVE→TO_BE_TESTED→READY_TO_PROD→CLOSED`); the
pipeline order is server-side config the TUI doesn't know. So a server-side,
pipeline-aware revert is real new capability.

- **Service** `revertEntity({containerType, id, version})` in `src/services/lifecycle.ts`,
  sibling of `advanceEntity`. Transaction: version-check (CONFLICT); refuse from
  terminal state (CLOSED/WNI → INVALID_OPERATION); `prev = getPrevState(...)`,
  refuse if null (first state → INVALID_OPERATION); `UPDATE status=prev, version+1`;
  run the shared `applyTransitionSideEffects` core for consistency. No blocked
  guard (going backward is not progress). Returns `AdvanceOutcome`.
- **Endpoint** `POST /ui/{tasks,features}/:id/revert` (body: `{version}`), via a
  `revertEntityHandler` in `src/ui/move.ts` mirroring `moveEntityHandler`; routed
  in `src/server/http.ts` next to the `moveTo` block.
- **Client** `client.revert(kind, id, version)` in `src/tui/client.ts`.
- **TUI key** `b` ("back") in `App.tsx` for the selected entity; footer updated.

## Gap 2 — terminate dependent-warning

Terminating (move → `WILL_NOT_IMPLEMENT`) deliberately does **not** auto-unblock
the things it was blocking; today the human gets no signal those dependents are
now stranded. Surface them.

- **Service:** in `applyTransitionSideEffects`, when `newStatus === EXIT_STATE`,
  attach `affectedDependents = findAffectedDependents(id)`. When the cascade rolls
  a parent **feature** to WNI (`checkFeatureSideEffects` all-WNI branch), also
  return that feature's affected dependents. Add `affectedDependents?` to
  `AdvanceOutcome` / `TransitionSideEffects`; push a human message
  (`"N dependent(s) still blocked — reassess"`).
- **Handler:** include `affectedDependents` in `moveEntityHandler`'s response data.
- **Client/TUI:** `client.move` returns the outcome (not `void`); the move handler
  surfaces the warning via `setMessage`.

## Implementation order (TDD — failing test first each step)

1. `revertEntity` service + `lifecycle` tests (happy back-step; CONFLICT; terminal
   refuse; first-state refuse; longer-pipeline back-step).
2. `affectedDependents` in `applyTransitionSideEffects`/`moveEntity` + tests
   (direct terminate warns; cascade feature-WNI warns; non-terminal move = none).
3. `revertEntityHandler` + http route + tests (200 path + code→status mapping).
4. `moveEntityHandler` returns `affectedDependents` + test.
5. TUI: `client.revert`, `client.move` returns outcome, `b` key + warning message,
   footer; `App.test.tsx` + `client` mocks updated.

## Keymap addition

`b` = revert (step selected entity back one pipeline state). `w` stays = terminate
(→ WILL_NOT_IMPLEMENT), now warning about stranded dependents.

## Verification

`bun run typecheck` clean · `bun test` green (≥ current 486) · `bun run build:binary`
succeeds. Live: configure a 5-state pipeline, advance a task to READY_TO_PROD, `b`
steps it back; terminate a blocker, confirm the dependent warning.
