// Thin TUI HTTP client over the /ui/* API. Reuses the CLI's request() (which
// resolves the running daemon from the runfile and unwraps the envelope), so
// the TUI is just another client of the one daemon — it never opens the DB.

import { request } from '../cli/api-client';
import type { BoardLike } from './view-model';

export interface ProjectRef {
  id: string;
  name: string;
}

export interface DetailSection {
  title: string;
  usageDescription: string;
  content: string;
  ordinal: number;
}

export interface TaskDetail {
  task: {
    id: string;
    title: string;
    status: string;
    priority: string;
    summary?: string;
    description?: string | null;
    complexity?: number;
    version: number;
    blockedBy?: string[];
  };
  sections: DetailSection[];
}

export interface FeatureDetail {
  feature: {
    id: string;
    name: string;
    status: string;
    priority: string;
    summary?: string;
    description?: string | null;
    version: number;
  };
  sections: DetailSection[];
}

// Unwrapped /ui move response. `affectedDependents` is populated when the move
// lands on WILL_NOT_IMPLEMENT (terminate): those dependents are NOT auto-unblocked
// and need manual reassessment, so the TUI warns about them.
export interface MoveOutcome {
  newStatus?: string;
  messages?: string[];
  affectedDependents?: Array<{ id: string; type: 'task' | 'feature' }>;
}

export interface TuiClient {
  listProjects(): Promise<ProjectRef[]>;
  fetchBoard(projectId: string): Promise<BoardLike>;
  fetchTaskDetail(id: string): Promise<TaskDetail>;
  fetchFeatureDetail(id: string): Promise<FeatureDetail>;
  move(kind: 'task' | 'feature', id: string, targetStatus: string, version: number): Promise<MoveOutcome>;
  revert(kind: 'task' | 'feature', id: string, version: number): Promise<void>;
  editTask(
    id: string,
    fields: Record<string, unknown>,
    version: number,
    sections?: Record<string, string>
  ): Promise<void>;
  editFeature(
    id: string,
    fields: Record<string, unknown>,
    version: number,
    sections?: Record<string, string>
  ): Promise<void>;
  createFeature(projectId: string, fields: Record<string, unknown>): Promise<{ id: string }>;
  createTask(featureId: string, fields: Record<string, unknown>): Promise<{ id: string }>;
}

export function httpTuiClient(home: string): TuiClient {
  return {
    async listProjects() {
      const data = (await request(home, '/ui/projects')) as { projects: ProjectRef[] };
      return data.projects;
    },
    async fetchBoard(projectId) {
      return (await request(home, `/ui/projects/${encodeURIComponent(projectId)}/board`)) as BoardLike;
    },
    async fetchTaskDetail(id) {
      return (await request(home, `/ui/tasks/${encodeURIComponent(id)}`)) as TaskDetail;
    },
    async fetchFeatureDetail(id) {
      return (await request(home, `/ui/features/${encodeURIComponent(id)}`)) as FeatureDetail;
    },
    async move(kind, id, targetStatus, version) {
      const path = kind === 'task' ? `/ui/tasks/${id}/moveTo` : `/ui/features/${id}/moveTo`;
      return (await request(home, path, { method: 'POST', body: { targetStatus, version } })) as MoveOutcome;
    },
    async revert(kind, id, version) {
      const path = kind === 'task' ? `/ui/tasks/${id}/revert` : `/ui/features/${id}/revert`;
      await request(home, path, { method: 'POST', body: { version } });
    },
    async editTask(id, fields, version, sections) {
      await request(home, `/ui/tasks/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: { ...fields, version, ...(sections ? { sections } : {}) },
      });
    },
    async editFeature(id, fields, version, sections) {
      await request(home, `/ui/features/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: { ...fields, version, ...(sections ? { sections } : {}) },
      });
    },
    async createFeature(projectId, fields) {
      return (await request(home, `/ui/projects/${encodeURIComponent(projectId)}/features`, {
        method: 'POST',
        body: fields,
      })) as { id: string };
    },
    async createTask(featureId, fields) {
      return (await request(home, `/ui/features/${encodeURIComponent(featureId)}/tasks`, {
        method: 'POST',
        body: fields,
      })) as { id: string };
    },
  };
}
