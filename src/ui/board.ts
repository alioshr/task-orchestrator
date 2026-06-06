// Shared human-client read (TUI + GUI): a project's whole board in ONE call —
// the project plus its features, each carrying its tasks. Distinct from the
// LLM-facing /agent/* reads (which are deliberately narrow: next/context).
//
// Returns { status, body } with the standard envelope; src/server/http.ts maps
// it straight onto the HTTP response.

import { getProject } from '../repos/projects';
import { searchFeatures } from '../repos/features';
import { searchTasks } from '../repos/tasks';
import type { Feature, Task } from '../domain/types';

export interface FeatureWithTasks extends Feature {
  tasks: Task[];
}

export interface BoardData {
  project: { id: string; name: string };
  features: FeatureWithTasks[];
}

export type BoardResponse =
  | { status: number; body: { success: true; data: BoardData } }
  | { status: number; body: { success: false; code: string; error: string } };

function fail(status: number, code: string, error: string): BoardResponse {
  return { status, body: { success: false, code, error } };
}

export function projectBoard(projectId: string | null | undefined): BoardResponse {
  const id = projectId?.trim();
  if (!id) {
    return fail(422, 'MISSING_FIELD', '`id` is required');
  }

  const proj = getProject(id);
  if (!proj.success) {
    return proj.code === 'NOT_FOUND'
      ? fail(404, 'NOT_FOUND', proj.error)
      : fail(500, proj.code ?? 'INTERNAL', proj.error);
  }

  const feats = searchFeatures({ projectId: id });
  if (!feats.success) {
    return fail(500, 'INTERNAL', feats.error);
  }

  const features: FeatureWithTasks[] = [];
  for (const feature of feats.data) {
    const tasks = searchTasks({ featureId: feature.id });
    if (!tasks.success) {
      return fail(500, 'INTERNAL', tasks.error);
    }
    features.push({ ...feature, tasks: tasks.data });
  }

  return {
    status: 200,
    body: {
      success: true,
      data: { project: { id: proj.data.id, name: proj.data.name }, features },
    },
  };
}
