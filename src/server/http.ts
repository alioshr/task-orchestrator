// HTTP route layer (Phase 1 spike, Task 1.5).
//
// WHY this is a PURE handler factory: buildFetchHandler() returns a
// (req: Request) => Response|Promise<Response>. It performs NO boot
// side-effects and does NOT call ensureDefaultTemplates on import — it only
// ROUTES + MAPS composeStory's typed result onto HTTP. Startup ordering (the
// env-before-BE-import footgun, migrations, ensure-defaults) is owned solely by
// src/server/main.ts. Keeping side effects out of this module is what lets
// tests exercise it against the preload-migrated temp DB without re-pointing
// the DB or re-running boot.
//
// Routes / contract (from the design plan's endpoint contract):
//   GET  /healthz            -> 200 { ok: true }
//   POST /agent/stories:plan -> coarse parse/shape guard, then composeStory:
//       composeStory {success:true}                         -> 200
//       code in {MISSING_FIELD, BAD_TEMPLATE,
//                INVALID_DEPENDENCY, UNKNOWN_SECTION,
//                MISSING_REQUIRED_SECTION}                   -> 422
//       code === 'INTERNAL'                                  -> 500
//   anything else                                            -> 404
//
// The coarse guard runs BEFORE composeStory and owns parse + top-level shape
// (malformed JSON; non-object body; `story` not an object; `tasks` not an
// array or containing a non-object entry; `dependencies` present but not an
// array). composeStory Phase A still defensively validates runtime field types,
// priorities, section maps, and dependency entries because this handler casts
// untrusted JSON to the TypeScript contract. A top-level try/catch additionally
// guarantees that any unexpected throw still returns JSON (defense in depth).

import { composeStory } from '../compose/story';
import type {
  ComposeStoryInput,
  ComposeStoryResult,
} from '../compose/story';
import { resolveProject } from '../agent/resolve-project';
import { createProjectHandler } from '../agent/create-project';
import { nextTask } from '../agent/next-task';
import { taskContext } from '../agent/task-context';
import { startTask, completeTask, blockTask } from '../agent/lifecycle';
import { projectBoard, projectsList } from '../ui/board';
import { moveEntityHandler, revertEntityHandler } from '../ui/move';
import { editTaskHandler, editFeatureHandler } from '../ui/edit';
import { taskDetail, featureDetail } from '../ui/detail';
import { createFeatureHandler, createTaskHandler } from '../ui/create';

const JSON_HEADERS = { 'Content-Type': 'application/json' } as const;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: JSON_HEADERS,
  });
}

// composeStory failure code -> HTTP status. INTERNAL is the only 500; every
// other (validation) code is 422. Centralized so the mapping is exact and
// reviewable in one place.
function statusForFailureCode(code: string): 422 | 500 {
  return code === 'INTERNAL' ? 500 : 422;
}

// Coarse, STRUCTURAL guard only — never domain validation (that is
// composeStory's job). Returns the parsed object on success, or a 422
// MISSING_FIELD Response describing why the body is structurally unusable.
async function parseAndShapeCheck(
  req: Request
): Promise<{ ok: true; body: ComposeStoryInput } | { ok: false; res: Response }> {
  let parsed: unknown;
  try {
    parsed = await req.json();
  } catch {
    return {
      ok: false,
      res: json(422, {
        success: false,
        code: 'MISSING_FIELD',
        error: 'request body is not valid JSON',
      }),
    };
  }

  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      res: json(422, {
        success: false,
        code: 'MISSING_FIELD',
        error: 'request body must be a JSON object',
      }),
    };
  }

  // Only top-level shapes that make the request unusable as a story-planning
  // body. Field types, blankness, priority values, section-map values, and
  // dependency-entry semantics remain composeStory Phase A's checks.
  const obj = parsed as Record<string, unknown>;

  const isObject = (v: unknown): v is Record<string, unknown> =>
    v !== null && typeof v === 'object' && !Array.isArray(v);

  if (!isObject(obj.story)) {
    return {
      ok: false,
      res: json(422, {
        success: false,
        code: 'MISSING_FIELD',
        error: '`story` must be an object',
      }),
    };
  }

  if (!Array.isArray(obj.tasks)) {
    return {
      ok: false,
      res: json(422, {
        success: false,
        code: 'MISSING_FIELD',
        error: '`tasks` must be an array',
      }),
    };
  }
  for (let i = 0; i < obj.tasks.length; i++) {
    if (!isObject(obj.tasks[i])) {
      return {
        ok: false,
        res: json(422, {
          success: false,
          code: 'MISSING_FIELD',
          error: `\`tasks[${i}]\` must be an object`,
        }),
      };
    }
  }

  if (obj.dependencies !== undefined && !Array.isArray(obj.dependencies)) {
    return {
      ok: false,
      res: json(422, {
        success: false,
        code: 'MISSING_FIELD',
        error: '`dependencies` must be an array when present',
      }),
    };
  }

  return { ok: true, body: parsed as ComposeStoryInput };
}

function mapComposeResult(result: ComposeStoryResult): Response {
  if (result.success) {
    return json(200, { success: true, data: result.data });
  }
  const status = statusForFailureCode(result.code);
  if (status === 500) {
    return json(500, {
      success: false,
      code: 'INTERNAL',
      error: result.error,
    });
  }
  // `details` only exists on a validation failure and is optional there.
  const details =
    'details' in result ? result.details : undefined;
  return json(422, {
    success: false,
    code: result.code,
    error: result.error,
    ...(details !== undefined ? { details } : {}),
  });
}

/**
 * Build the pure fetch handler. No boot/migration/ensure side effects: the
 * caller (main.ts in production; the preload in tests) is responsible for
 * having pointed the BE at the right migrated DB before requests arrive.
 */
export function buildFetchHandler(): (
  req: Request
) => Response | Promise<Response> {
  return async (req: Request): Promise<Response> => {
    // Defense-in-depth: every response from every path MUST be JSON with
    // Content-Type: application/json. The coarse guard rejects the known
    // structural shapes that would throw in composeStory; this catch is the
    // last line so an unexpected throw (composeStory throwing instead of
    // returning, JSON.stringify throwing, etc.) still yields a clean JSON 500
    // rather than a bare Bun 500.
    try {
      const url = new URL(req.url);

      if (req.method === 'GET' && url.pathname === '/healthz') {
        return json(200, { ok: true });
      }

      if (req.method === 'POST' && url.pathname === '/agent/stories:plan') {
        const guarded = await parseAndShapeCheck(req);
        if (!guarded.ok) return guarded.res;
        return mapComposeResult(composeStory(guarded.body));
      }

      if (req.method === 'POST' && url.pathname === '/agent/projects') {
        let parsed: unknown;
        try { parsed = await req.json(); }
        catch {
          return json(422, {
            success: false,
            code: 'MISSING_FIELD',
            error: 'request body is not valid JSON',
          });
        }
        const { status, body } = createProjectHandler(parsed);
        return json(status, body);
      }

      if (req.method === 'GET' && url.pathname === '/agent/projects/resolve') {
        const { status, body } = resolveProject(url.searchParams.get('name'));
        return json(status, body);
      }

      if (req.method === 'GET' && url.pathname === '/agent/tasks/next') {
        const { status, body } = nextTask(url.searchParams.get('projectId'));
        return json(status, body);
      }

      if (req.method === 'GET' && url.pathname === '/ui/projects') {
        const { status, body } = projectsList();
        return json(status, body);
      }

      if (req.method === 'GET') {
        const contextMatch = url.pathname.match(/^\/agent\/tasks\/([^/]+)\/context$/);
        if (contextMatch) {
          const { status, body } = taskContext(contextMatch[1]);
          return json(status, body);
        }
        // Human-client board read (TUI + GUI).
        const boardMatch = url.pathname.match(/^\/ui\/projects\/([^/]+)\/board$/);
        if (boardMatch) {
          const { status, body } = projectBoard(boardMatch[1]);
          return json(status, body);
        }
        // Human-client task detail (task + sections).
        const detailMatch = url.pathname.match(/^\/ui\/tasks\/([^/]+)$/);
        if (detailMatch) {
          const { status, body } = taskDetail(detailMatch[1]!);
          return json(status, body);
        }
        // Human-client feature detail (feature + sections).
        const featureDetailMatch = url.pathname.match(/^\/ui\/features\/([^/]+)$/);
        if (featureDetailMatch) {
          const { status, body } = featureDetail(featureDetailMatch[1]!);
          return json(status, body);
        }
      }

      if (req.method === 'PATCH') {
        const taskEdit = url.pathname.match(/^\/ui\/tasks\/([^/]+)$/);
        if (taskEdit) {
          let parsed: unknown;
          try { parsed = await req.json(); }
          catch {
            return json(422, {
              success: false,
              code: 'MISSING_FIELD',
              error: 'request body is not valid JSON',
            });
          }
          const { status, body } = editTaskHandler(taskEdit[1]!, parsed);
          return json(status, body);
        }

        const featureEdit = url.pathname.match(/^\/ui\/features\/([^/]+)$/);
        if (featureEdit) {
          let parsed: unknown;
          try { parsed = await req.json(); }
          catch {
            return json(422, {
              success: false,
              code: 'MISSING_FIELD',
              error: 'request body is not valid JSON',
            });
          }
          const { status, body } = editFeatureHandler(featureEdit[1]!, parsed);
          return json(status, body);
        }
      }

      if (req.method === 'POST') {
        // Human-client create (TUI + GUI): one entity at a time.
        const featureCreate = url.pathname.match(/^\/ui\/projects\/([^/]+)\/features$/);
        const taskCreate = url.pathname.match(/^\/ui\/features\/([^/]+)\/tasks$/);
        if (featureCreate || taskCreate) {
          let parsed: unknown;
          try { parsed = await req.json(); }
          catch {
            return json(422, {
              success: false,
              code: 'MISSING_FIELD',
              error: 'request body is not valid JSON',
            });
          }
          const { status, body } = featureCreate
            ? createFeatureHandler(featureCreate[1]!, parsed)
            : createTaskHandler(taskCreate![1]!, parsed);
          return json(status, body);
        }

        // Human-client freeform move (TUI + GUI).
        const taskMove = url.pathname.match(/^\/ui\/tasks\/([^/]+)\/moveTo$/);
        const featureMove = url.pathname.match(/^\/ui\/features\/([^/]+)\/moveTo$/);
        if (taskMove || featureMove) {
          let parsed: unknown;
          try { parsed = await req.json(); }
          catch {
            return json(422, {
              success: false,
              code: 'MISSING_FIELD',
              error: 'request body is not valid JSON',
            });
          }
          const containerType = taskMove ? 'task' : 'feature';
          const moveId = (taskMove ?? featureMove)![1]!;
          const { status, body } = moveEntityHandler(containerType, moveId, parsed);
          return json(status, body);
        }

        // Human-client revert (TUI + GUI): step one pipeline state back.
        const taskRevert = url.pathname.match(/^\/ui\/tasks\/([^/]+)\/revert$/);
        const featureRevert = url.pathname.match(/^\/ui\/features\/([^/]+)\/revert$/);
        if (taskRevert || featureRevert) {
          let parsed: unknown;
          try { parsed = await req.json(); }
          catch {
            return json(422, {
              success: false,
              code: 'MISSING_FIELD',
              error: 'request body is not valid JSON',
            });
          }
          const containerType = taskRevert ? 'task' : 'feature';
          const revertId = (taskRevert ?? featureRevert)![1]!;
          const { status, body } = revertEntityHandler(containerType, revertId, parsed);
          return json(status, body);
        }

        const lifecycleMatch = url.pathname.match(/^\/agent\/tasks\/([^/]+)\/(start|complete|block)$/);
        if (lifecycleMatch) {
          const taskId = lifecycleMatch[1]!;
          const action = lifecycleMatch[2] as 'start' | 'complete' | 'block';
          if (action === 'start') {
            const { status, body } = startTask(taskId);
            return json(status, body);
          }
          if (action === 'complete') {
            const { status, body } = completeTask(taskId);
            return json(status, body);
          }
          // block — request body required.
          let parsed: unknown;
          try { parsed = await req.json(); }
          catch {
            return json(422, {
              success: false,
              code: 'MISSING_FIELD',
              error: 'request body is not valid JSON',
            });
          }
          const { status, body } = blockTask(taskId, parsed);
          return json(status, body);
        }
      }

      return json(404, { success: false, error: 'not found' });
    } catch (err) {
      return json(500, {
        success: false,
        code: 'INTERNAL',
        error: err instanceof Error ? err.message : String(err),
      });
    }
  };
}

/**
 * Convenience: start a Bun.serve bound to `port` (0 = ephemeral) using the
 * pure handler. Returns the Bun Server so the caller can read `.url` / `.stop`.
 * main.ts uses this; tests may use it or call buildFetchHandler() directly.
 */
export function createServer(port = 0) {
  return Bun.serve({ port, fetch: buildFetchHandler() });
}
