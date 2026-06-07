import { describe, it, expect } from 'bun:test';
import { createProject } from '../../src/repos/projects';
import { createFeature } from '../../src/repos/features';
import { createTask } from '../../src/repos/tasks';
import { addSection } from '../../src/repos/sections';
import { ContentFormat, EntityType, Priority } from '../../src/domain/types';
import { taskDetail } from '../../src/ui/detail';

function seedTaskWithSections() {
  const p = createProject({ name: `dt-${Date.now()}-${Math.random()}`, summary: 's' });
  if (!p.success) throw new Error('seed project');
  const f = createFeature({ projectId: p.data.id, name: 'F', summary: 's', priority: Priority.HIGH });
  if (!f.success) throw new Error('seed feature');
  const t = createTask({ featureId: f.data.id, title: 'T', summary: 's', priority: Priority.HIGH, complexity: 1 });
  if (!t.success) throw new Error('seed task');

  for (const [i, title] of ['Implementation Plan', 'Verification'].entries()) {
    const s = addSection({
      entityType: EntityType.TASK,
      entityId: t.data.id,
      title,
      usageDescription: `${title} desc`,
      content: `content for ${title}`,
      contentFormat: ContentFormat.MARKDOWN,
    });
    if (!s.success) throw new Error(`seed section ${i}`);
  }
  return t.data.id;
}

describe('taskDetail', () => {
  it('returns the task plus its sections', () => {
    const id = seedTaskWithSections();
    const res = taskDetail(id);
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    if (res.body.success) {
      expect((res.body.data.task as { id: string }).id).toBe(id);
      expect(res.body.data.sections.map((s) => s.title)).toEqual([
        'Implementation Plan',
        'Verification',
      ]);
      expect(res.body.data.sections[0]!.content).toContain('Implementation Plan');
    }
  });

  it('404s for an unknown task', () => {
    expect(taskDetail('ffffffffffffffffffffffffffffffff').status).toBe(404);
  });

  it('422s when the id is missing', () => {
    expect(taskDetail('').status).toBe(422);
  });
});
