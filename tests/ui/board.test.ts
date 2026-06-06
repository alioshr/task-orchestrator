import { describe, it, expect } from 'bun:test';
import { createProject } from '../../src/repos/projects';
import { createFeature } from '../../src/repos/features';
import { createTask } from '../../src/repos/tasks';
import { Priority } from '../../src/domain/types';
import { projectBoard, projectsList } from '../../src/ui/board';

// Shared human-client read: a project's whole board (features each with their
// tasks) in ONE call. Runs against the real migrated temp DB; scoped to the
// unique ids this test seeds.

function seedBoard() {
  const proj = createProject({ name: `board-proj-${Date.now()}`, summary: 's' });
  if (!proj.success) throw new Error('seed project failed');
  const projectId = proj.data.id;

  const feat = createFeature({ projectId, name: 'Feat', summary: 'fs', priority: Priority.HIGH });
  if (!feat.success) throw new Error('seed feature failed');
  const featureId = feat.data.id;

  const t0 = createTask({ featureId, title: 'T0', summary: 's0', priority: Priority.HIGH, complexity: 3 });
  const t1 = createTask({ featureId, title: 'T1', summary: 's1', priority: Priority.LOW, complexity: 2 });
  if (!t0.success || !t1.success) throw new Error('seed tasks failed');

  return { projectId, featureId, taskIds: [t0.data.id, t1.data.id] };
}

describe('projectBoard', () => {
  it('returns the project with its features, each carrying its tasks', () => {
    const { projectId, featureId, taskIds } = seedBoard();

    const res = projectBoard(projectId);
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    if (!res.body.success) return;

    expect(res.body.data.project.id).toBe(projectId);
    expect(res.body.data.features).toHaveLength(1);

    const feature = res.body.data.features[0]!;
    expect(feature.id).toBe(featureId);
    expect(feature.tasks.map((t) => t.id).sort()).toEqual([...taskIds].sort());
    expect(feature.tasks.map((t) => t.title).sort()).toEqual(['T0', 'T1']);
  });

  it('404s for an unknown project', () => {
    const res = projectBoard('ffffffffffffffffffffffffffffffff');
    expect(res.status).toBe(404);
    expect(res.body.success).toBe(false);
  });

  it('422s when the id is missing', () => {
    const res = projectBoard('');
    expect(res.status).toBe(422);
    expect(res.body.success).toBe(false);
  });
});

describe('projectsList', () => {
  it('lists projects as {id, name}', () => {
    const { projectId } = seedBoard();
    const res = projectsList();
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    if (res.body.success) {
      expect(res.body.data.projects.some((p) => p.id === projectId)).toBe(true);
      expect(res.body.data.projects.every((p) => typeof p.name === 'string')).toBe(true);
    }
  });
});
