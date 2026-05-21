# Independent Whole-Spike Review Brief — task-orchestrator-gui Phase 1

> **For the reviewing agent:** You are reviewing a completed Phase-1 spike for production-direction soundness. Be skeptical and INDEPENDENT. Read the actual code and RUN the commands. Do NOT trust this brief's claims, the commit messages, or any prior review — verify everything yourself. Each task already had a two-stage review during development; your job is the cross-cutting, whole-system pass that per-task reviews miss (a real broken-entrypoint defect once slipped past a per-task spec review because tests exercised a module in isolation and never ran the actual server — so: actually run things end to end).

You are reviewing code changes for production-direction readiness (this is a spike whose verdict gates expanding into Phase 2 — not a merge-to-shared-main).

## Environment

- **Repo:** `/Users/alioshr/Documents/dev/personal/task-orchestrator-gui` (standalone git repo, branch `main`, all work committed to `main` — there is no PR target; "ready to merge" ⇒ "is this sound to build Phase 2 on, or are there defects to fix first").
- **Runtime:** Bun (use `bun`, `bun test`, `bun install`; never node/npm). First, `bun install`.
- **The BE it composes:** the npm package `@allpepper/task-orchestrator` (installed in `node_modules/`; reference source also at sibling `/Users/alioshr/Documents/dev/personal/task-orchestrator`). **Hard constraint under review: this spike must NOT have modified the BE.** The GUI repo composes the BE via the published package only.

## What Was Implemented

A new "composition-root" repo that turns the old MCP task-orchestrator's chatty agent workflow (~75–90 MCP round trips to plan one feature) into a single coarse, validated HTTP macro call. It does NOT reimplement the domain — it composes the BE's repos/services. Pieces:

- **Composition seam + env boot** (`src/boot/home.ts`, `tests/setup.ts`, `bunfig.toml`): resolves an app DB home, non-destructive legacy adopt, sets `TASK_ORCHESTRATOR_HOME` before any BE import (the BE opens its SQLite DB at module-load).
- **First-party typecheck gate** (`scripts/typecheck.ts`, `package.json`): `bun run typecheck` fails only on `src/`|`tests/` diagnostics and exits 0 if the only errors are the BE's own pre-existing strict-mode debt; `bun run typecheck:full` is raw `tsc` and is intentionally red on that BE debt.
- **Template resolution** (`src/compose/templates.ts`): resolve a template (explicit id or the GUI-owned `gui:default`) with typed failures.
- **GUI-owned default templates** (`src/compose/ensure-defaults.ts`): idempotently ensures canonical `gui:default` Story/Task templates exist via BE repos (the BE seeds none).
- **Dependency field-write** (`src/compose/deps.ts`): mirrors the BE's `blocked_by` write (A blocks B), idempotent.
- **`composeStory` macro** (`src/compose/story.ts` + write-symbol-free `src/compose/validate-story.ts` + `src/compose/types.ts` + pure constants): **validate-before-write** — Phase A is pure validation (zero writes; any validation failure is atomic by construction); Phase B writes feature+tasks+sections+deps, with best-effort `deleteFeature(cascade)` compensation on an unexpected fault. Typed result union.
- **HTTP route** (`src/server/http.ts` pure handler factory; `src/server/main.ts` boot launcher → dynamic `src/server/runtime.ts` → migrate→initConfig→ensureDefaultTemplates→serve): `POST /agent/stories:plan`, `GET /healthz`; code→HTTP mapping (validation codes→422, INTERNAL→500); always-JSON.
- **Thin skill + acceptance gate** (`skills/orchestrator-planning-v2/SKILL.md`, `tests/acceptance/spike.test.ts`, `docs/plans/2026-05-18-spike-results.md`): a thin skill + a no-mock out-of-process acceptance proving a skill-only agent plans a real 3-task story in 1 HTTP call with entities equivalent to the MCP `apply_template`+`manage_sections` path.

## Requirements/Plan (judge against the REVISED spec, not original assumptions)

- **Primary spec:** `docs/plans/2026-05-18-task-orchestrator-gui-design.md` — read it fully. It was revised mid-spike; the binding state is what's at HEAD, including the **Resolved Decisions** and **Deferred Follow-ups** sections.
- **Verdict doc:** `docs/plans/2026-05-18-spike-results.md` — the Phase-1 gate write-up. Independently re-derive its numbers; flag any over-claim or buried caveat.
- **Three architectural forks that were resolved during the spike (verify each is sound, not just internally consistent):**
  1. Two-phase migrate seam — the BE has no auto-migration; env must be set before any BE import.
  2. Option A — the GUI repo owns/ensures `gui:default` templates because the BE seeds none.
  3. **Validate-before-write** — the original "wrap the whole macro in one `transaction()`" was FALSIFIED: BE `repos/tasks.ts`/`repos/sections.ts` use raw `db.run('BEGIN TRANSACTION')`, impossible to nest. Atomicity is now: all validation failures atomic by construction (Phase A zero-writes) + best-effort compensating delete for unexpected Phase-B faults. **This is NOT true ACID across the write phase — assess whether the spike's claims honestly reflect that.**
- **Two tracked upstream BE follow-ups** (Deferred Follow-ups in the plan): BE strict-mode type debt; BE transaction inconsistency. These are intentionally out of Phase 1 scope — do not treat them as defects of this repo, but DO verify they are honestly disclosed and that the quarantine/compensation are sound interim choices.

## Non-Negotiables — explicitly verify each holds

1. **No BE changes.** Confirm nothing under `node_modules/@allpepper/task-orchestrator` is patched and the design did not require editing the sibling BE repo. The GUI composes via deep imports of the published package only.
2. **No AI attribution in ANY commit.** Run the root-inclusive attribution sweep below and grep every commit body+trailer for `Co-Authored-By`/`Claude`/`Anthropic`/AI. All commits must be solely authored by the repo git user.
3. **No Electron** anywhere (it was an explicit hard user constraint; GUI shell is deferred — just confirm nothing snuck in).
4. **No mocks** in any test — all tests must hit the real BE against a real migrated temp DB. Verify, don't assume.
5. **First-party typecheck policy** is a deliberate, sound quarantine (not hiding first-party errors). Confirm `bun run typecheck` would actually fail on a real `src/`/`tests/` error (try injecting one in a scratch file, observe exit 1, remove it) and that `typecheck:full` is red ONLY on the 3 known BE diagnostics.

## Git Range to Review

**Base (repo root / first commit):** `80e9f5d`
**Head:** `4285b0c`

```bash
cd /Users/alioshr/Documents/dev/personal/task-orchestrator-gui
git log --reverse --format='%h %s' 4285b0c
git diff --stat 4b825dc642cb6eb9a060e54bf8d69288fbee4904..4285b0c
# Review the full tree at HEAD and the commit-by-commit trail.
```
19 commits total. The history interleaves `feat`/`fix`/`refactor` with `docs` commits that lock decisions and review outcomes — the commit trail itself is part of what to assess (was the process disciplined; do fix commits actually resolve the stated review items).

## Review Checklist

**Code quality:** clean separation (compose/ vs server/ vs boot/); typed discriminated-union results; error handling at the HTTP and compose boundaries; DRY across the compose modules; edge cases (blank/whitespace required sections, unknown section titles, out-of-range/self deps, malformed HTTP bodies).

**Architecture:** Is "compose the BE, don't reimplement it" actually honored (only `deps.ts` mirrors a tiny BE write — justified? any other hidden duplication)? Is Phase-A purity STRUCTURAL (does `src/compose/validate-story.ts` import zero BE write symbols, even transitively via `src/compose/types.ts`/`src/compose/templates.ts`)? Is the env-ordering seam robust because `main.ts` has no static BE-dependent imports before its dynamic runtime import? Is the typecheck quarantine the right call vs. a footgun?

**Testing:** real BE, real migrated temp DB, NO mocks; assertions scoped to unique created ids/names (the temp DB is shared/order-independent across files — any global-count assertion is a bug); the acceptance test (`tests/acceptance/spike.test.ts`) genuinely spawns the real `src/server/main.ts` out-of-process and reads back REAL persisted state (not the HTTP echo — that would be circular). **Prove the acceptance bites:** perturb one critical assertion (e.g. `expect(httpCalls).toBe(1)`→`99`), confirm FAIL, revert, confirm PASS. Leave the tree clean.

**Requirements:** all plan requirements met against the REVISED spec; no scope creep; the caveats in the spike-results doc are accurate and complete (no project-create/resolve or read endpoint yet; atomicity is validate-before-write + best-effort compensation, not ACID; acceptance acts AS a deterministic skill-following agent, not a real LLM).

**Production readiness / soundness:** Does `main.ts` actually start? Run it (`PORT=<free> TASK_ORCHESTRATOR_HOME=<fresh tmp> bun run src/server/main.ts`), hit `/healthz` and a real `POST /agent/stories:plan`, then kill it. Is the non-destructive legacy DB adopt truly non-destructive? Any data-loss path in the compensation/cascade?

## Commands to run (and report exact output)

```bash
bun install
bun test                                   # expect all green
bun run typecheck                          # expect exit 0, ONLY 3 quarantined BE diagnostics
bun run typecheck:full                     # expect red ONLY on those same 3 BE diagnostics
bun build src/server/main.ts --target bun --outfile /tmp/_rev_main.js && echo BUILD_OK && rm -f /tmp/_rev_main.js
bun test tests/acceptance/spike.test.ts    # the gate; then perturb-to-prove-it-bites
# Attribution sweep across every commit:
git log --format='%H %an <%ae>%n%b' 4285b0c | grep -iE 'co-authored|claude|anthropic|(^|[^[:alpha:]])ai([^[:alpha:]]|$)' && echo 'ATTRIBUTION FOUND (defect)' || echo 'attribution clean'
```
If any scratch file is created, delete it; leave `git status` clean and any perturbation reverted.

## Output Format

### Strengths
[Specific, with file:line.]

### Issues

#### Critical (Must Fix) — bugs, data-loss, broken functionality, a constraint violated (BE edited / AI attribution / mock used / first-party type error hidden)
#### Important (Should Fix before Phase 2) — architecture problems, dishonest/over-claimed acceptance, missing-but-required behavior, real test gaps
#### Minor (Nice to Have) — style, docs, comment rot

For each: `file:line` · what's wrong · why it matters · how to fix.

### Recommendations
[Cross-cutting improvements; what to harden before Phase 2.]

### Assessment

**Is Phase 1 sound to build Phase 2 on?** [Yes / No / With fixes]
**Is the spike's "validated" verdict honest?** [Yes / No — why]
**Reasoning:** [1–3 sentences, technical.]

## Critical Rules
- Categorize by ACTUAL severity. Don't mark nitpicks Critical; don't soften a real constraint violation to Minor.
- Be specific (file:line), explain WHY, verify by running — not by trusting this brief or the commit messages.
- Give a clear, unambiguous verdict.
