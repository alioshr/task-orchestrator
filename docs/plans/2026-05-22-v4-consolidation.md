# v4.0 Consolidation — one repo, no MCP, HTTP-only Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Use superpowers:test-driven-development for Phase 3 (the new endpoint).

**Goal:** Fold `task-orchestrator-gui` into `task-orchestrator`, delete the MCP layer entirely, ship a single HTTP-only orchestrator at version 4.0.0, and archive the GUI repo.

**Architecture:** The HTTP layer (agent endpoints + planning macro + server runtime) currently lives in the GUI repo and consumes the BE via a `file:` link, calling BE `repos`/`services` directly — it never goes through MCP tools. We move that HTTP layer into the BE `src/` tree, rewrite its cross-package imports to relative paths, delete the MCP server + tool layer + SDK dependency, add a `POST /agent/projects` endpoint so the system is HTTP-self-contained, fix the BE strict-mode type debt that was previously quarantined, and bump to 4.0.0 (breaking).

**Tech Stack:** Bun (runtime + test + sqlite), TypeScript (strict, `noUncheckedIndexedAccess`), `Bun.serve` HTTP. No Express, no MCP SDK after this.

---

## Context & locked decisions

These were settled in conversation before this plan (do not re-litigate):

- **MCP is deleted, not preserved as legacy.** No HTTP consumer uses the MCP tools; deleting them loses nothing the HTTP layer relies on.
- **The 4 "trapped" tools are dropped, not extracted:** `revert`, `terminate`, `manage-dependency`, `sync`. Their logic was inline in the tool handler (never a service). They are documented in `docs/deferred-mcp-tools.md` with recovery anchor commit `527c3af`, to be rebuilt as HTTP features when the GUI needs them. `revert` and `terminate` are the ones we know we'll want.
- **`POST /agent/projects` is in scope** — without it you cannot drive the system end-to-end over HTTP (no way to create a project to plan against).
- **The 3 quarantined BE type-debt diagnostics are fixed** (and likely a few more surface once the whole repo is typechecked). The GUI's quarantine script is deleted; `typecheck` becomes plain `tsc --noEmit`.
- **The `desktop/` native GUI shell is NOT in this plan** — it stays future.
- **Single package identity:** keep name `@allpepper/task-orchestrator`; bump to `4.0.0`.

## Critical-path risks (read before starting)

1. **Boot ordering is load-bearing.** The BE opens its SQLite DB at module-load time from `TASK_ORCHESTRATOR_HOME`. `src/boot/home.ts` sets that env and imports NO BE code, and `src/server/main.ts` imports it first, then dynamically imports the rest. Preserve this verbatim. Never add a static BE import above the boot step.
2. **Import rewrite depth.** Every `@allpepper/task-orchestrator/src/X` import becomes relative. All moved **source** files sit one level under `src/` (`src/{agent,compose,boot,server}/*`), so `@allpepper/task-orchestrator/src/` → `../`. **Test** files vary by depth: `tests/*.ts` → `../src/`, `tests/<sub>/*.ts` → `../../src/`. This applies to both static `import` and dynamic `await import(...)`.
3. **Test harness reconciliation.** BE preloads `["./src/test-env.ts", "./src/test-setup.ts"]`; GUI preloads `["./tests/setup.ts"]`. All three do the same thing (temp `HOME` → `runMigrations` → `initConfig`; none seed templates). The merged repo keeps **BE's** preload and deletes the GUI one. Watch for cross-suite data collisions (two suites sharing one migrated DB per run) — well-written tests assert on IDs they created, so this should be fine; the test gate catches any leak.
4. **History.** Files are copied across repos (cross-repo `git mv` isn't possible). The moved files' git history stays in the archived GUI repo. That's acceptable.

**Recommended:** do this on a `v4-consolidation` branch and squash-merge, given the size. The repo's habit is direct-to-main — your call, but a branch is safer here.

---

## Phase 0 — Pre-flight

### Task 0.1: Verify clean state

**Step 1:** Commit the planning artifacts this session already created in BE so the tree is clean (they are untracked: `docs/deferred-mcp-tools.md`, `docs/plans/2026-05-22-v4-consolidation.md`).

```bash
cd /Users/alioshr/Documents/dev/personal/task-orchestrator
git add docs/deferred-mcp-tools.md docs/plans/2026-05-22-v4-consolidation.md
git commit -m "docs: v4 consolidation plan + deferred-MCP-tools recovery record"
```

**Step 2:** In both repos, confirm clean working trees and green baselines.

```bash
cd /Users/alioshr/Documents/dev/personal/task-orchestrator && git status --short && bun test
cd /Users/alioshr/Documents/dev/personal/task-orchestrator-gui && git status --short && bun test
```

Expected: both trees clean; BE 339 pass / GUI 90 pass (or current counts), 0 fail.

**Step 2 (optional, recommended):** create the working branch in BE.

```bash
cd /Users/alioshr/Documents/dev/personal/task-orchestrator && git checkout -b v4-consolidation
```

---

## Phase 1 — Consolidate sources (additive; MCP still present)

Goal: every file in one repo, all imports relative, **both** the existing MCP suite and the moved HTTP suite green. MCP is still present at the end of this phase.

### Task 1.1: Copy GUI source, tests, skills, scripts, docs into BE

**Files:**
- Copy `task-orchestrator-gui/src/{agent,compose,boot,server}` → `task-orchestrator/src/{agent,compose,boot,server}`
- Copy `task-orchestrator-gui/tests` → `task-orchestrator/tests`
- Copy `task-orchestrator-gui/skills` → `task-orchestrator/skills`
- Copy `task-orchestrator-gui/scripts` → `task-orchestrator/scripts`
- Copy `task-orchestrator-gui/docs/plans/*` → `task-orchestrator/docs/plans/` (BE `docs/` exists; `docs/plans/` does not yet)

**Step 1:** Copy (do not delete the source GUI repo yet — it stays until Phase 6).

```bash
cd /Users/alioshr/Documents/dev/personal
mkdir -p task-orchestrator/tests task-orchestrator/docs/plans
cp -R task-orchestrator-gui/src/agent task-orchestrator/src/agent
cp -R task-orchestrator-gui/src/compose task-orchestrator/src/compose
cp -R task-orchestrator-gui/src/boot task-orchestrator/src/boot
cp -R task-orchestrator-gui/src/server task-orchestrator/src/server
cp -R task-orchestrator-gui/tests/. task-orchestrator/tests/
# BE already has skills/ (the old MCP-era orchestrator-discovery/execution/planning).
# Use /. so GUI's v2 skills land BESIDE them, not nested under skills/skills.
# The stale MCP-era skills are deleted in Phase 5 (Task 5.2).
cp -R task-orchestrator-gui/skills/. task-orchestrator/skills/
cp -R task-orchestrator-gui/scripts task-orchestrator/scripts
cp -R task-orchestrator-gui/docs/plans/. task-orchestrator/docs/plans/
```

**Note:** BE has a file `src/server.ts` (MCP) and now a dir `src/server/` (HTTP). They coexist (different names) until Phase 2 deletes `src/server.ts`.

**Step 2 (verify):** confirm the new dirs/files exist.

```bash
cd /Users/alioshr/Documents/dev/personal/task-orchestrator && ls src/agent src/compose src/boot src/server tests skills scripts docs/plans
```

### Task 1.2: Rewrite cross-package imports to relative

**Step 1:** Rewrite imports in moved **source** files (all one level under `src/`): `@allpepper/task-orchestrator/src/` → `../`.

```bash
cd /Users/alioshr/Documents/dev/personal/task-orchestrator
grep -rl "@allpepper/task-orchestrator/src/" src/agent src/compose src/boot src/server \
  | xargs sed -i '' 's#@allpepper/task-orchestrator/src/#../#g'
```

**Step 2:** Rewrite imports in **test** files. Depth-based for normal imports — BUT the `tests/acceptance/*` files are a special case (see Step 3).

```bash
cd /Users/alioshr/Documents/dev/personal/task-orchestrator
# nested test files EXCEPT acceptance (tests/<sub>/*.ts): two levels up
grep -rl "@allpepper/task-orchestrator/src/" tests/*/ 2>/dev/null \
  | grep -v '/acceptance/' \
  | xargs sed -i '' 's#@allpepper/task-orchestrator/src/#../../src/#g'
# top-level test files (tests/*.ts): one level up
for f in tests/*.ts; do [ -f "$f" ] && sed -i '' 's#@allpepper/task-orchestrator/src/#../src/#g' "$f"; done
```

**Step 3 — acceptance `bun -e` snippets are NOT depth-relative.** `tests/acceptance/{execute-loop,spike}.test.ts` import the BE only inside `bun -e` strings that run in a subprocess whose **cwd is the repo root** (`Bun.spawnSync(['bun','-e',...], { cwd: join(import.meta.dir,'..','..') })`). From repo root the correct specifier is `./src/...`, not `../../src/...` (which resolves ABOVE the repo and fails — verified). These files contain NO normal static BE import (the design forbids importing `@allpepper` in-process there), so a blanket `./src/` rewrite of just these files is correct:

```bash
cd /Users/alioshr/Documents/dev/personal/task-orchestrator
sed -i '' 's#@allpepper/task-orchestrator/src/#./src/#g' tests/acceptance/*.test.ts
# Safety check: confirm acceptance files have no static (in-process) BE import.
grep -n "^import .*@allpepper\|^import .*\.\./src" tests/acceptance/*.test.ts && echo "REVIEW: unexpected static BE import in acceptance" || echo "ok: acceptance uses bun -e only"
```

**Step 4 (verify):** no `@allpepper/task-orchestrator` import specifiers remain in code (only comments may mention it; those are fine to leave or clean later).

```bash
grep -rn "from '@allpepper/task-orchestrator\|import('@allpepper/task-orchestrator" src tests scripts
```
Expected: no matches.

### Task 1.3: Reconcile the test harness (single preload)

**Files:**
- Modify: `task-orchestrator/bunfig.toml`
- Delete: `task-orchestrator/tests/setup.ts` (the copied GUI preload)

**Step 1:** Confirm BE `bunfig.toml` keeps BE's preload and nothing references the GUI preload:

```toml
[test]
preload = ["./src/test-env.ts", "./src/test-setup.ts"]
```

**Step 2:** Delete the copied GUI preload (BE's two-file preload covers the same setup):

```bash
cd /Users/alioshr/Documents/dev/personal/task-orchestrator && rm -f tests/setup.ts
```

If any moved test imported `tests/setup` directly, repoint or remove that import (preload is global; tests should not import it). Grep:

```bash
grep -rn "setup'" tests || true
```

### Task 1.4: Merge package.json (minimal — keep MCP for this phase)

**Files:** Modify `task-orchestrator/package.json`

**Step 1:** Remove the GUI's `file:` self-dependency concern — BE has no such dep, so nothing to remove. Add `typescript` to `devDependencies` (the GUI had it; BE only had it as a peer) so `tsc` is runnable in-repo:

```jsonc
"devDependencies": {
  "@types/bun": "latest",
  "typescript": "^5",
  "semantic-release": "^24.0.0",
  "@semantic-release/changelog": "^6.0.3",
  "@semantic-release/git": "^10.0.1"
}
```

Leave `@modelcontextprotocol/sdk` and the MCP `bin`/`start` for now (deleted in Phase 2). Run `bun install` to refresh the lockfile.

### Task 1.5: Gate — full suite green with both layers present

**Step 1:** Run the whole suite.

```bash
cd /Users/alioshr/Documents/dev/personal/task-orchestrator && bun test
```
Expected: BE tests + moved HTTP/compose/server/acceptance tests all pass. Investigate any failure as either (a) a missed import rewrite, (b) a cross-suite data collision, or (c) a missed preload. Fix before proceeding.

**Step 2:** Commit.

```bash
git add -A && git commit -m "refactor: consolidate HTTP layer into task-orchestrator (MCP still present)"
```

---

## Phase 2 — Delete the MCP layer

### Task 2.1: Delete MCP server, tools, runtime-status, and orphaned path helpers

**Files:**
- Delete: `src/server.ts` (MCP entry)
- Delete: `src/runtime-status.ts` (only imported by `server.ts`)
- Delete: `src/tools/` (all 25 tools + `__tests__` + `registry.ts`)
- Modify: `src/storage-paths.ts` — remove `resolveOrchestratorRuntimeDirPath` and `resolveOrchestratorRuntimeStatusPath` (only used by the deleted `runtime-status.ts`)

**Step 1:** Delete.

```bash
cd /Users/alioshr/Documents/dev/personal/task-orchestrator
rm -f src/server.ts src/runtime-status.ts
rm -rf src/tools
```

**Step 2:** Remove the two now-orphaned helpers at the bottom of `src/storage-paths.ts` (the `resolveOrchestratorRuntimeDirPath` and `resolveOrchestratorRuntimeStatusPath` functions). Verify nothing else references them:

```bash
grep -rn "resolveOrchestratorRuntime" src tests
```
Expected: no matches after removal.

**Step 3:** Confirm `src/index.ts` does not export tools (it does not today) and still type-resolves — it re-exports `domain`, `repos`, `services/{workflow,status-validator}`, `config`, `bootstrap`, `db`, `runMigrations`. Leave `bootstrap.ts` in place (harmless library helper; the HTTP runtime does its own migrate/initConfig). No change expected.

### Task 2.2: Remove the MCP dependency and repoint package metadata

**Files:** Modify `package.json`

**Step 1:** Apply:
- `version`: `4.0.0`
- `description`: `HTTP task orchestration server with SQLite persistence` (drop "MCP server")
- `keywords`: remove `"mcp"`; (optional) add `"http"`
- `bin`: `{ "task-orchestrator": "src/server/main.ts" }`
- `scripts.start`: `bun run src/server/main.ts`
- `scripts.dev`: `bun --watch run src/server/main.ts`
- `dependencies`: remove `@modelcontextprotocol/sdk` (keep `yaml`)

**Step 2 — make the bin target a real executable.** The deleted `src/server.ts` was the bin and had `#!/usr/bin/env bun` + mode `100755`; the new target `src/server/main.ts` has neither, so an installed CLI (`npx`/global bin) would be broken even though `bun run start` works. Add the shebang as the **first line** of `src/server/main.ts` (above the `import '../boot/home';` line — a leading shebang does not break the load-bearing boot-first ordering) and mark it executable.

```bash
cd /Users/alioshr/Documents/dev/personal/task-orchestrator
# prepend shebang if missing
head -1 src/server/main.ts | grep -q '^#!/usr/bin/env bun' || \
  printf '#!/usr/bin/env bun\n%s' "$(cat src/server/main.ts)" > src/server/main.ts
chmod +x src/server/main.ts
git update-index --chmod=+x src/server/main.ts 2>/dev/null || true
```

**Step 3:** Refresh install and prove the SDK is gone.

```bash
bun install
grep -rn "@modelcontextprotocol" . --include="*.ts" --include="package.json" | grep -v node_modules
```
Expected: no matches.

**Step 4 — gate the actual bin, not just `bun run start`.** Execute the bin path directly to prove the shebang resolves and the CLI boots:

```bash
PORT=0 timeout 5 ./src/server/main.ts 2>&1 | grep -q "listening on" && echo "bin OK" || echo "bin BROKEN"
```
Expected: `bin OK` (server boots via the shebang). Then ensure nothing is left running.

### Task 2.3: Gate — no MCP anywhere, suite green

**Step 1:** Prove the MCP surface is gone.

```bash
grep -rn "McpServer\|server.tool(\|registerAllTools\|@modelcontextprotocol\|register.*Tool" src tests | grep -v node_modules
```
Expected: no matches.

**Step 2:** Run the suite (tool tests are gone with `src/tools/`; service-level tests `selection.test.ts`/`lifecycle.test.ts` retain coverage of the core logic).

```bash
bun test
```
Expected: green. If a moved test referenced a deleted tool module, delete/repoint that test (the 4 dropped tools have no service replacement — that loss is intentional, see `docs/deferred-mcp-tools.md`).

**Step 3:** Commit.

```bash
git add -A && git commit -m "feat!: remove MCP layer — HTTP-only orchestrator (BREAKING)"
```

---

## Phase 3 — `POST /agent/projects` (TDD)

REQUIRED SUB-SKILL: Use superpowers:test-driven-development.

### Task 3.1: Write the failing handler test

**Files:** Create `tests/server/create-project.test.ts`

**Step 1:** Write the test (mirrors the envelope convention in `src/agent/resolve-project.ts`).

```ts
import { test, expect } from 'bun:test';
import { createProjectHandler } from '../../src/agent/create-project';
import { findProjectByExactName } from '../../src/repos/projects';

test('creates a project and returns 201 with identity', () => {
  const res = createProjectHandler({ name: 'Plan Alpha', summary: 'a summary' });
  expect(res.status).toBe(201);
  const body = res.body as any;
  expect(body.success).toBe(true);
  expect(body.data.project.name).toBe('Plan Alpha');
  expect(typeof body.data.project.id).toBe('string');

  // persisted and resolvable
  const found = findProjectByExactName('Plan Alpha');
  expect(found.success).toBe(true);
});

test('rejects blank name with 422 MISSING_FIELD', () => {
  const res = createProjectHandler({ summary: 'x' });
  expect(res.status).toBe(422);
  expect((res.body as any).code).toBe('MISSING_FIELD');
});

test('rejects missing/blank summary with 422 MISSING_FIELD (not BE VALIDATION_ERROR)', () => {
  // createProject() itself throws ValidationError on a blank summary; the
  // endpoint must catch this structurally at the edge and return the
  // MISSING_FIELD convention, never leak VALIDATION_ERROR.
  const missing = createProjectHandler({ name: 'No Summary' });
  expect(missing.status).toBe(422);
  expect((missing.body as any).code).toBe('MISSING_FIELD');
  const blank = createProjectHandler({ name: 'Blank Summary', summary: '   ' });
  expect(blank.status).toBe(422);
  expect((blank.body as any).code).toBe('MISSING_FIELD');
});

test('rejects non-object body with 422 MISSING_FIELD', () => {
  const res = createProjectHandler(null);
  expect(res.status).toBe(422);
  expect((res.body as any).code).toBe('MISSING_FIELD');
});
```

> **Decision: `summary` is required at the endpoint.** The BE `createProject` rejects a blank `summary` with `VALIDATION_ERROR`. Rather than leak that, the handler treats missing/blank `summary` as a structural `MISSING_FIELD` (same convention as `name`), so the BE validation path is never reached for it.

**Step 2:** Run — expect failure (module not found).

```bash
bun test tests/server/create-project.test.ts
```
Expected: FAIL (`Cannot find module '../../src/agent/create-project'`).

### Task 3.2: Implement the handler

**Files:** Create `src/agent/create-project.ts`

```ts
import { createProject } from '../repos/projects';
import { mapBeFailure } from './adapter';

export interface CreateProjectResponse {
  status: number;
  body: unknown;
}

export function createProjectHandler(body: unknown): CreateProjectResponse {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return {
      status: 422,
      body: { success: false, code: 'MISSING_FIELD', error: 'request body must be a JSON object' },
    };
  }
  const obj = body as Record<string, unknown>;
  const name = typeof obj.name === 'string' ? obj.name.trim() : '';
  if (!name) {
    return {
      status: 422,
      body: { success: false, code: 'MISSING_FIELD', error: '`name` is required' },
    };
  }
  const summary = typeof obj.summary === 'string' ? obj.summary.trim() : '';
  if (!summary) {
    return {
      status: 422,
      body: { success: false, code: 'MISSING_FIELD', error: '`summary` is required' },
    };
  }
  const description = typeof obj.description === 'string' ? obj.description : undefined;

  const res = createProject({ name, summary, description });
  if (!res.success) {
    const mapped = mapBeFailure({ beCode: res.code, beError: res.error });
    return { status: mapped.status, body: { success: false, code: mapped.code, error: mapped.error } };
  }
  return {
    status: 201,
    body: { success: true, data: { project: { id: res.data.id, name: res.data.name } } },
  };
}
```

> Verify against `src/repos/projects.ts`: `createProject({ name, summary, description?, tags? }): Result<Project>` and that `Result` exposes `.success`/`.data`/`.code`/`.error` (same shape `resolve-project.ts` consumes). Adjust if the real types differ.

**Step 1:** Run — expect pass.

```bash
bun test tests/server/create-project.test.ts
```
Expected: PASS.

### Task 3.3: Wire the route

**Files:** Modify `src/server/http.ts`

**Step 1:** Add the import alongside the other agent imports:

```ts
import { createProjectHandler } from '../agent/create-project';
```

**Step 2:** Add the route inside `buildFetchHandler` (before the final 404; distinct from the GET `/agent/projects/resolve` route):

```ts
if (req.method === 'POST' && url.pathname === '/agent/projects') {
  let parsed: unknown;
  try { parsed = await req.json(); }
  catch {
    return json(422, { success: false, code: 'MISSING_FIELD', error: 'request body is not valid JSON' });
  }
  const { status, body } = createProjectHandler(parsed);
  return json(status, body);
}
```

**Step 3:** Add a routing test to `tests/server/http.test.ts` (or a new routing test) exercising `buildFetchHandler` with `POST /agent/projects`. Run the server suite.

```bash
bun test tests/server
```
Expected: PASS.

**Step 4:** Commit.

```bash
git add -A && git commit -m "feat: POST /agent/projects (HTTP-self-contained seeding)"
```

---

## Phase 4 — Fix type debt; real typecheck gate

### Task 4.1: Replace the quarantine script with a plain typecheck

**Files:**
- Delete: `scripts/typecheck.ts` (the quarantine was only meaningful across packages)
- Modify: `package.json` scripts

**Step 1:** Set scripts:

```jsonc
"scripts": {
  "start": "bun run src/server/main.ts",
  "dev": "bun --watch run src/server/main.ts",
  "test": "bun test",
  "typecheck": "tsc --noEmit",
  "prepublishOnly": "bun test"
}
```

Remove the old `typecheck:full` (now identical) and delete `scripts/typecheck.ts`. Ensure `tsconfig.json` has `include: ["src/**/*", "tests/**/*"]` (adopt the GUI tsconfig's include/exclude; the compiler options are otherwise identical to BE's).

### Task 4.2: Fix all first-party diagnostics

**Step 1:** Run the real typecheck and capture every diagnostic.

```bash
cd /Users/alioshr/Documents/dev/personal/task-orchestrator && bun run typecheck
```

**Step 2:** Fix each. Known ones (under `noUncheckedIndexedAccess`):
- `src/db/migrate.ts` ~line 61: `version: Number.parseInt(match[1]!, 10)` (guarded by the `if (!match) throw` above; group 1 always present).
- `src/db/migrate.ts` ~line 190: `applySchemaRepair(migrations[0]!)` (guarded by `migrations.length === 1`).
- `src/storage-paths.ts` ~line 66: resolve the `process.env` → `StoragePathEnv` assignment diagnostic (e.g. pass an explicit `{ TASK_ORCHESTRATOR_HOME: process.env.TASK_ORCHESTRATOR_HOME, HOME: process.env.HOME }`, matching the real reported error).

Expect possibly **more** than these three: BE source was never typechecked before (no `typecheck` script existed), and the whole tree is now in scope. Fix each minimally (prefer non-null assertions only where an existing runtime guard proves safety; otherwise a real narrowing).

**Step 3:** Gate.

```bash
bun run typecheck
```
Expected: exit 0, no output diagnostics.

**Step 4:** Commit.

```bash
git add -A && git commit -m "fix: resolve strict-mode type debt; typecheck = tsc --noEmit"
```

---

## Phase 5 — Capstone acceptance + docs/skills

### Task 5.1: Make the acceptance gate fully HTTP-self-contained

**Files:** Modify `tests/acceptance/execute-loop.test.ts` (or add `tests/acceptance/full-loop.test.ts`)

**Step 1:** Drive the entire flow over HTTP against an out-of-process server, with **no `bun -e`/direct-repo seeding**: `POST /agent/projects` → `POST /agent/stories:plan` → execute loop (`resolve` → `next` → `context` → `start`/`complete`). Assert a final task reaches `CLOSED` by re-reading over HTTP (`GET /agent/tasks/:id/context`).

**Step 2:** Run.

```bash
bun test tests/acceptance
```
Expected: PASS — proves the consolidated, MCP-free system is self-contained over HTTP.

### Task 5.2: Update skills + docs

**Files:** `skills/orchestrator-planning-v2/SKILL.md`, `skills/orchestrator-execute-v2/SKILL.md`, the 3 stale BE skill dirs, the acceptance test helpers, any README

**Step 1 — delete the stale MCP-era skills.** BE shipped `skills/orchestrator-discovery`, `skills/orchestrator-execution`, `skills/orchestrator-planning` — these choreograph the now-deleted MCP tools and are superseded by the v2 HTTP skills. Remove them.

```bash
cd /Users/alioshr/Documents/dev/personal/task-orchestrator
rm -rf skills/orchestrator-discovery skills/orchestrator-execution skills/orchestrator-planning
```

**Step 2 — decouple the acceptance wait-helper from the log prefix BEFORE renaming the prefix.** `tests/acceptance/{execute-loop,spike}.test.ts` block on the exact string `[task-orchestrator-gui] listening on`. Change those waits to match only `listening on` (substring) so the prefix rename can't break them:

```bash
cd /Users/alioshr/Documents/dev/personal/task-orchestrator
sed -i '' "s#\[task-orchestrator-gui\] listening on#listening on#g" tests/acceptance/*.test.ts
```

**Step 3 — sweep the prefix/framing rename across src AND tests.** Replace `[task-orchestrator-gui]` log prefixes and "GUI"/"composition root" framing in moved code with `task-orchestrator`. Update skill docs: base URL/port (`PORT || 3000`), document `POST /agent/projects`, remove MCP references.

```bash
grep -rn "task-orchestrator-gui\|tasks-gui\|composition root\|MCP\|mcp" skills src tests README.md 2>/dev/null
```
Resolve each hit. **Include `tests/` in this sweep** (Step 2 already fixed the wait-helpers; verify no other test asserts on the old prefix). Leave historical design docs under `docs/plans/` as-is.

**Step 4 (verify):** re-run the acceptance suite after the rename to prove the wait-helpers still match.

```bash
bun test tests/acceptance
```
Expected: PASS.

### Task 5.3: Full gate + manual smoke

**Step 1:**

```bash
bun test && bun run typecheck
```
Expected: all green, exit 0.

**Step 2 (manual):** start the server and exercise the loop with curl.

```bash
PORT=3000 bun run start &
curl -s localhost:3000/healthz
curl -s -X POST localhost:3000/agent/projects -H 'content-type: application/json' -d '{"name":"Smoke","summary":"s"}'
# then plan + execute against the returned project id
```
Confirm it works, then stop the server.

**Step 3:** Commit.

```bash
git add -A && git commit -m "test: HTTP-self-contained acceptance gate; update skills/docs for v4"
```

---

## Phase 6 — Archive the GUI repo

### Task 6.1: Mark the GUI repo archived

**Files:** Create `task-orchestrator-gui/ARCHIVED.md`

**Step 1:** Write a short note: consolidated into `task-orchestrator` as of 2026-05-22 (v4.0); this repo is read-only history; moved-file history lives here. Do NOT delete the directory (it's the history anchor for the moved files and the deferred-tools recovery context).

```bash
cd /Users/alioshr/Documents/dev/personal/task-orchestrator-gui && git add ARCHIVED.md && git commit -m "docs: archive — consolidated into task-orchestrator v4.0"
```

(Optional, your call: rename the directory to `task-orchestrator-gui.archived`. Nothing references it after consolidation.)

### Task 6.2: Final verification & wrap-up

**Step 1:** In the consolidated repo, final green check and a clean tree.

```bash
cd /Users/alioshr/Documents/dev/personal/task-orchestrator && bun test && bun run typecheck && git status --short
```

**Step 2:** If on a branch, finish per superpowers:finishing-a-development-branch (squash-merge to main or open a PR). Push only when you ask the user.

---

## Definition of done

- One repo (`task-orchestrator`), no `src/server.ts` / `src/tools/` / `runtime-status.ts`, no `@modelcontextprotocol/sdk`.
- `bun test` green; `bun run typecheck` exit 0 (no quarantine).
- `POST /agent/projects` exists; the acceptance gate runs the full plan→execute loop over HTTP with zero direct-repo seeding.
- `package.json` at `4.0.0`, `bin`/`start` → `src/server/main.ts`.
- `docs/deferred-mcp-tools.md` present (recovery anchor `527c3af`).
- GUI repo carries `ARCHIVED.md`.
