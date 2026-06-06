// Thin TUI HTTP client over the /ui/* API. Reuses the CLI's request() (which
// resolves the running daemon from the runfile and unwraps the envelope), so
// the TUI is just another client of the one daemon — it never opens the DB.

import { request } from '../cli/api-client';
import type { BoardLike } from './view-model';

export interface ProjectRef {
  id: string;
  name: string;
}

export interface TuiClient {
  listProjects(): Promise<ProjectRef[]>;
  fetchBoard(projectId: string): Promise<BoardLike>;
  move(kind: 'task' | 'feature', id: string, targetStatus: string, version: number): Promise<void>;
  editTask(id: string, fields: Record<string, unknown>, version: number): Promise<void>;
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
    async move(kind, id, targetStatus, version) {
      const path = kind === 'task' ? `/ui/tasks/${id}/moveTo` : `/ui/features/${id}/moveTo`;
      await request(home, path, { method: 'POST', body: { targetStatus, version } });
    },
    async editTask(id, fields, version) {
      await request(home, `/ui/tasks/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: { ...fields, version },
      });
    },
  };
}
