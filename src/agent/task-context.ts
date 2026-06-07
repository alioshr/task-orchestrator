/**
 * GET /agent/tasks/:id/context handler logic.
 *
 * Assembles the coarse READ bundle an executing agent needs in one call —
 * locked design (P2.a section 2):
 *   task    : id, title, summary, description?, priority, complexity, status,
 *             version (informational), blockedReason, sections{}
 *   feature : id, name, summary, description?, sections{}     (null if absent)
 *   project : { id, name } identity-only                       (null if absent)
 *   blockedBy / blocks : [{ id, title, status }]
 *
 * Uses `repos/*` and `services/pipeline-helpers` for reads only — no selection
 * or lifecycle policy lives here. Siblings are intentionally excluded
 * (YAGNI).
 */
import { getTask } from '../repos/tasks';
import { getFeature } from '../repos/features';
import { getProject } from '../repos/projects';
import { getSections } from '../repos/sections';
import { findAffectedDependents } from '../services/pipeline-helpers';
import { queryOne, normalizeUuid } from '../repos/base';
import { EntityType } from '../domain/types';
import type { Section } from '../domain/types';
import { mapBeFailure } from './adapter';

const UUID_SHAPE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{32})$/i;

interface DepRef {
  id: string;
  title: string | null;
  status: string | null;
}

function sectionsByTitle(sections: Section[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const s of sections) out[s.title] = s.content;
  return out;
}

function lookupBlocker(id: string): DepRef {
  // NO_OP is the BE's manual-block marker (see block tool / blockEntity).
  // Surface it with the consistent {id,title,status} shape so the agent
  // sees ALL blockers in one array — blockedReason on the task carries
  // the explanatory text.
  if (id === 'NO_OP') return { id: 'NO_OP', title: 'NO_OP', status: 'NO_OP' };

  const t = queryOne<{ title: string; status: string }>(
    'SELECT title, status FROM tasks WHERE id = ?',
    [id]
  );
  if (t) return { id, title: t.title, status: t.status };

  const f = queryOne<{ name: string; status: string }>(
    'SELECT name, status FROM features WHERE id = ?',
    [id]
  );
  if (f) return { id, title: f.name, status: f.status };

  // Orphan blocker reference (e.g. blocker was hard-deleted). Preserve the
  // id so the agent can see it; nulls signal "unresolvable."
  return { id, title: null, status: null };
}

function lookupDependent(ref: { id: string; type: 'task' | 'feature' }): DepRef {
  if (ref.type === 'task') {
    const t = queryOne<{ title: string; status: string }>(
      'SELECT title, status FROM tasks WHERE id = ?',
      [ref.id]
    );
    return t ? { id: ref.id, title: t.title, status: t.status } : { id: ref.id, title: null, status: null };
  }
  const f = queryOne<{ name: string; status: string }>(
    'SELECT name, status FROM features WHERE id = ?',
    [ref.id]
  );
  return f ? { id: ref.id, title: f.name, status: f.status } : { id: ref.id, title: null, status: null };
}

export interface TaskContextResponse {
  status: number;
  body: unknown;
}

export function taskContext(taskId: string | null | undefined): TaskContextResponse {
  const id = (taskId ?? '').trim();
  if (!id) {
    return {
      status: 422,
      body: { success: false, code: 'MISSING_FIELD', error: '`id` is required' },
    };
  }
  if (!UUID_SHAPE.test(id)) {
    return {
      status: 422,
      body: { success: false, code: 'MISSING_FIELD', error: '`id` must be a UUID' },
    };
  }

  const taskRes = getTask(normalizeUuid(id));
  if (!taskRes.success) {
    const mapped = mapBeFailure({ beCode: taskRes.code, beError: taskRes.error });
    return {
      status: mapped.status,
      body: { success: false, code: mapped.code, error: mapped.error },
    };
  }
  const task = taskRes.data;

  // Sections for the task.
  const taskSectionsRes = getSections(task.id, EntityType.TASK);
  const taskSections = taskSectionsRes.success ? sectionsByTitle(taskSectionsRes.data) : {};

  // Optional parent feature + its sections.
  let featureBundle: {
    id: string;
    name: string;
    summary: string;
    description?: string;
    sections: Record<string, string>;
  } | null = null;
  let projectIdFromFeature: string | undefined;
  if (task.featureId) {
    const featRes = getFeature(task.featureId);
    if (featRes.success) {
      const featSectionsRes = getSections(featRes.data.id, EntityType.FEATURE);
      featureBundle = {
        id: featRes.data.id,
        name: featRes.data.name,
        summary: featRes.data.summary,
        description: featRes.data.description,
        sections: featSectionsRes.success ? sectionsByTitle(featSectionsRes.data) : {},
      };
      projectIdFromFeature = featRes.data.projectId;
    }
  }

  // Project identity only — falls back to feature.projectId when the task
  // doesn't carry projectId directly (the BE derives projectId via feature
  // when createTask is called with featureId, but defensive either way).
  let projectBundle: { id: string; name: string } | null = null;
  const projectId = task.projectId ?? projectIdFromFeature;
  if (projectId) {
    const projRes = getProject(projectId);
    if (projRes.success) {
      projectBundle = { id: projRes.data.id, name: projRes.data.name };
    }
  }

  const blockedBy: DepRef[] = task.blockedBy.map(lookupBlocker);
  const blocks: DepRef[] = findAffectedDependents(task.id).map(lookupDependent);

  return {
    status: 200,
    body: {
      success: true,
      data: {
        task: {
          id: task.id,
          title: task.title,
          summary: task.summary,
          description: task.description,
          priority: task.priority,
          complexity: task.complexity,
          status: task.status,
          version: task.version,
          blockedReason: task.blockedReason ?? null,
          sections: taskSections,
        },
        feature: featureBundle,
        project: projectBundle,
        blockedBy,
        blocks,
      },
    },
  };
}
