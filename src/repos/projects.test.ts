import { describe, it, expect, beforeEach, afterAll } from 'bun:test';
import { db } from '../db/client';
import { Priority } from '../domain/types';
import {
  createProject,
  getProject,
  updateProject,
  deleteProject,
  searchProjects,
  getProjectOverview,
  findProjectByExactName,
} from './projects';
import { createFeature, getFeature } from './features';
import { createTask, getTask } from './tasks';
import { createMolecule, getMolecule } from './graph-molecules';
import { createAtom, getAtom } from './graph-atoms';
import { appendChangelog } from './graph-changelog';

// Clean all relevant tables in correct FK order
function cleanTables() {
  db.run('DELETE FROM graph_changelog');
  db.run('DELETE FROM graph_atoms');
  db.run('DELETE FROM graph_molecules');
  db.run('DELETE FROM sections');
  db.run('DELETE FROM entity_tags');
  db.run('DELETE FROM tasks');
  db.run('DELETE FROM features');
  db.run('DELETE FROM projects');
}

beforeEach(() => {
  cleanTables();
});

afterAll(() => {
  cleanTables();
});

describe('createProject', () => {
  it('should create a project with minimal required fields', () => {
    const result = createProject({
      name: 'Test Project',
      summary: 'A test project summary'
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.id).toBeDefined();
      expect(result.data.name).toBe('Test Project');
      expect(result.data.summary).toBe('A test project summary');
      expect(result.data.version).toBe(1);
      expect(result.data.createdAt).toBeInstanceOf(Date);
      expect(result.data.modifiedAt).toBeInstanceOf(Date);
    }
  });

  it('should create a project with all optional fields', () => {
    const result = createProject({
      name: 'Full Project',
      summary: 'A complete project',
      description: 'Detailed description here',
      tags: ['backend', 'api']
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.description).toBe('Detailed description here');
      expect(result.data.tags).toContain('backend');
      expect(result.data.tags).toContain('api');
      expect(result.data.tags?.length).toBe(2);
    }
  });

  it('should reject empty project name', () => {
    const result = createProject({
      name: '   ',
      summary: 'Test summary'
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.code).toBe('VALIDATION_ERROR');
      expect(result.error).toContain('name cannot be empty');
    }
  });

  it('should reject empty project summary', () => {
    const result = createProject({
      name: 'Test Project',
      summary: '   '
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.code).toBe('VALIDATION_ERROR');
      expect(result.error).toContain('summary cannot be empty');
    }
  });

  it('should normalize and deduplicate tags', () => {
    const result = createProject({
      name: 'Tagged Project',
      summary: 'Project with tags',
      tags: ['Backend', 'BACKEND', 'api', 'API']
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.tags).toBeDefined();
      expect(result.data.tags?.length).toBe(2);
      expect(result.data.tags).toContain('backend');
      expect(result.data.tags).toContain('api');
    }
  });

  it('should build search vector from name, summary, and description', () => {
    const result = createProject({
      name: 'Searchable Project',
      summary: 'This is searchable',
      description: 'With detailed information'
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.searchVector).toBeDefined();
      expect(result.data.searchVector).toContain('searchable');
    }
  });
});

describe('getProject', () => {
  it('should retrieve an existing project by id', () => {
    const created = createProject({
      name: 'Retrievable Project',
      summary: 'Can be retrieved'
    });

    expect(created.success).toBe(true);
    if (!created.success) return;

    const result = getProject(created.data.id);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.id).toBe(created.data.id);
      expect(result.data.name).toBe('Retrievable Project');
      expect(result.data.summary).toBe('Can be retrieved');
    }
  });

  it('should return error for non-existent project', () => {
    const result = getProject('non-existent-id-12345');

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.code).toBe('NOT_FOUND');
      expect(result.error).toContain('Project not found');
    }
  });

  it('should load tags with project', () => {
    const created = createProject({
      name: 'Tagged Project',
      summary: 'Has tags',
      tags: ['tag1', 'tag2']
    });

    expect(created.success).toBe(true);
    if (!created.success) return;

    const result = getProject(created.data.id);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.tags).toContain('tag1');
      expect(result.data.tags).toContain('tag2');
    }
  });
});

describe('updateProject', () => {
  it('should update project name', () => {
    const created = createProject({
      name: 'Original Name',
      summary: 'Original summary'
    });

    expect(created.success).toBe(true);
    if (!created.success) return;

    const result = updateProject(created.data.id, {
      name: 'Updated Name',
      version: 1
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.name).toBe('Updated Name');
      expect(result.data.summary).toBe('Original summary');
      expect(result.data.version).toBe(2);
    }
  });

  it('should update project summary', () => {
    const created = createProject({
      name: 'Test Project',
      summary: 'Original summary'
    });

    expect(created.success).toBe(true);
    if (!created.success) return;

    const result = updateProject(created.data.id, {
      summary: 'Updated summary',
      version: 1
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.summary).toBe('Updated summary');
      expect(result.data.version).toBe(2);
    }
  });

  it('should update project description', () => {
    const created = createProject({
      name: 'Test Project',
      summary: 'Test summary'
    });

    expect(created.success).toBe(true);
    if (!created.success) return;

    const result = updateProject(created.data.id, {
      description: 'New description',
      version: 1
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.description).toBe('New description');
      expect(result.data.version).toBe(2);
    }
  });

  it('should update project tags', () => {
    const created = createProject({
      name: 'Test Project',
      summary: 'Test summary',
      tags: ['old-tag']
    });

    expect(created.success).toBe(true);
    if (!created.success) return;

    const result = updateProject(created.data.id, {
      tags: ['new-tag1', 'new-tag2'],
      version: 1
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.tags).toContain('new-tag1');
      expect(result.data.tags).toContain('new-tag2');
      expect(result.data.tags).not.toContain('old-tag');
    }
  });

  it('should reject version conflict (optimistic locking)', () => {
    const created = createProject({
      name: 'Test Project',
      summary: 'Test summary'
    });

    expect(created.success).toBe(true);
    if (!created.success) return;

    const result = updateProject(created.data.id, {
      name: 'Updated Name',
      version: 999
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.code).toBe('VERSION_CONFLICT');
      expect(result.error).toContain('Version mismatch');
    }
  });

  it('should reject empty name', () => {
    const created = createProject({
      name: 'Test Project',
      summary: 'Test summary'
    });

    expect(created.success).toBe(true);
    if (!created.success) return;

    const result = updateProject(created.data.id, {
      name: '   ',
      version: 1
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.code).toBe('VALIDATION_ERROR');
    }
  });

  it('should reject empty summary', () => {
    const created = createProject({
      name: 'Test Project',
      summary: 'Test summary'
    });

    expect(created.success).toBe(true);
    if (!created.success) return;

    const result = updateProject(created.data.id, {
      summary: '   ',
      version: 1
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.code).toBe('VALIDATION_ERROR');
    }
  });

  it('should return error for non-existent project', () => {
    const result = updateProject('non-existent-id', {
      name: 'New Name',
      version: 1
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.code).toBe('NOT_FOUND');
    }
  });

  it('should update modifiedAt timestamp', () => {
    const created = createProject({
      name: 'Test Project',
      summary: 'Test summary'
    });

    expect(created.success).toBe(true);
    if (!created.success) return;

    const originalModifiedAt = created.data.modifiedAt;

    const result = updateProject(created.data.id, {
      name: 'Updated Name',
      version: 1
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.modifiedAt.getTime()).toBeGreaterThanOrEqual(originalModifiedAt.getTime());
    }
  });

  it('should rebuild search vector on update', () => {
    const created = createProject({
      name: 'Original',
      summary: 'Original summary'
    });

    expect(created.success).toBe(true);
    if (!created.success) return;

    const result = updateProject(created.data.id, {
      name: 'Updated Searchable',
      version: 1
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.searchVector).toContain('updated');
      expect(result.data.searchVector).toContain('searchable');
    }
  });
});

describe('deleteProject', () => {
  it('should delete an existing project', () => {
    const created = createProject({
      name: 'To Delete',
      summary: 'Will be deleted'
    });

    expect(created.success).toBe(true);
    if (!created.success) return;

    const result = deleteProject(created.data.id);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toBe(true);
    }

    // Verify it's actually deleted
    const getResult = getProject(created.data.id);
    expect(getResult.success).toBe(false);
  });

  it('should delete project tags when deleting project', () => {
    const created = createProject({
      name: 'Tagged Project',
      summary: 'Has tags',
      tags: ['tag1', 'tag2']
    });

    expect(created.success).toBe(true);
    if (!created.success) return;

    const result = deleteProject(created.data.id);

    expect(result.success).toBe(true);

    // Verify tags are deleted
    const rows = db.query('SELECT * FROM entity_tags WHERE entity_id = ? AND entity_type = ?')
      .all(created.data.id, 'PROJECT');
    expect(rows.length).toBe(0);
  });

  it('should return error for non-existent project', () => {
    const result = deleteProject('non-existent-id');

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.code).toBe('NOT_FOUND');
    }
  });

  it('should fail when project has features and cascade is not set', () => {
    const project = createProject({
      name: 'Project with Features',
      summary: 'Has children'
    });
    expect(project.success).toBe(true);
    if (!project.success) return;

    const feature = createFeature({
      projectId: project.data.id,
      name: 'Child Feature',
      summary: 'A child',
      priority: Priority.HIGH
    });
    expect(feature.success).toBe(true);

    const result = deleteProject(project.data.id);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.code).toBe('HAS_CHILDREN');
      expect(result.error).toContain('1 feature');
      expect(result.error).toContain('cascade: true');
    }
  });

  it('should fail when project has tasks and cascade is not set', () => {
    const project = createProject({
      name: 'Project with Tasks',
      summary: 'Has tasks'
    });
    expect(project.success).toBe(true);
    if (!project.success) return;

    const feature = createFeature({
      projectId: project.data.id,
      name: 'Feature with Task',
      summary: 'Has a task',
      priority: Priority.HIGH
    });
    expect(feature.success).toBe(true);
    if (!feature.success) return;

    const task = createTask({
      featureId: feature.data.id,
      title: 'Child Task',
      summary: 'A task',
      priority: Priority.HIGH,
      complexity: 3
    });
    expect(task.success).toBe(true);

    const result = deleteProject(project.data.id);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.code).toBe('HAS_CHILDREN');
      expect(result.error).toContain('1 feature');
    }
  });

  it('should delete project with features and tasks when cascade is true', () => {
    const project = createProject({
      name: 'Project to Cascade',
      summary: 'Will be cascade deleted'
    });
    expect(project.success).toBe(true);
    if (!project.success) return;

    const feature = createFeature({
      projectId: project.data.id,
      name: 'Feature to Delete',
      summary: 'Child feature',
      priority: Priority.HIGH
    });
    expect(feature.success).toBe(true);
    if (!feature.success) return;

    const task = createTask({
      featureId: feature.data.id,
      title: 'Task to Delete',
      summary: 'Child task',
      priority: Priority.HIGH,
      complexity: 3
    });
    expect(task.success).toBe(true);
    if (!task.success) return;

    const result = deleteProject(project.data.id, { cascade: true });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toBe(true);
    }

    // Verify project is deleted
    expect(getProject(project.data.id).success).toBe(false);

    // Verify feature is deleted
    expect(getFeature(feature.data.id).success).toBe(false);

    // Verify task is deleted
    expect(getTask(task.data.id).success).toBe(false);
  });

  it('should delete project sections, tags, and child entity tags when cascade is true', () => {
    const project = createProject({
      name: 'Tagged Project',
      summary: 'Has tags',
      tags: ['project-tag']
    });
    expect(project.success).toBe(true);
    if (!project.success) return;

    const feature = createFeature({
      projectId: project.data.id,
      name: 'Tagged Feature',
      summary: 'Has tags',
      priority: Priority.HIGH,
      tags: ['feature-tag']
    });
    expect(feature.success).toBe(true);
    if (!feature.success) return;

    const task = createTask({
      featureId: feature.data.id,
      title: 'Tagged Task',
      summary: 'Has tags',
      priority: Priority.HIGH,
      complexity: 3,
      tags: ['task-tag']
    });
    expect(task.success).toBe(true);
    if (!task.success) return;

    const result = deleteProject(project.data.id, { cascade: true });

    expect(result.success).toBe(true);

    // Verify all tags are deleted
    const projectTags = db.query('SELECT * FROM entity_tags WHERE entity_id = ?').all(project.data.id);
    const featureTags = db.query('SELECT * FROM entity_tags WHERE entity_id = ?').all(feature.data.id);
    const taskTags = db.query('SELECT * FROM entity_tags WHERE entity_id = ?').all(task.data.id);

    expect(projectTags.length).toBe(0);
    expect(featureTags.length).toBe(0);
    expect(taskTags.length).toBe(0);
  });

  it('should auto-derive projectId from feature when creating task with only featureId', () => {
    const project = createProject({
      name: 'Project with Feature-only Tasks',
      summary: 'Has tasks under features without explicit project_id'
    });
    expect(project.success).toBe(true);
    if (!project.success) return;

    const feature = createFeature({
      projectId: project.data.id,
      name: 'Feature with Task',
      summary: 'Has a task',
      priority: Priority.HIGH
    });
    expect(feature.success).toBe(true);
    if (!feature.success) return;

    // Create task with only feature_id - projectId should be auto-derived
    const task = createTask({
      featureId: feature.data.id,
      title: 'Task under Feature Only',
      summary: 'Only has feature_id explicitly set',
      priority: Priority.MEDIUM,
      complexity: 3
    });
    expect(task.success).toBe(true);
    if (!task.success) return;

    // Verify task has project_id auto-derived from feature
    const taskCheck = getTask(task.data.id);
    expect(taskCheck.success).toBe(true);
    if (taskCheck.success) {
      expect(taskCheck.data.projectId).toBe(project.data.id);
      expect(taskCheck.data.featureId).toBe(feature.data.id);
    }

    // Cascade delete should still work
    const result = deleteProject(project.data.id, { cascade: true });

    expect(result.success).toBe(true);

    // Verify all are deleted
    expect(getProject(project.data.id).success).toBe(false);
    expect(getFeature(feature.data.id).success).toBe(false);
    expect(getTask(task.data.id).success).toBe(false);
  });

  it('should cascade delete graph molecules, atoms, and changelog entries', () => {
    const project = createProject({ name: 'Graph Project', summary: 'Has graph entities' });
    expect(project.success).toBe(true);
    if (!project.success) return;

    const feature = createFeature({
      projectId: project.data.id,
      name: 'Feature',
      summary: 'Has tasks',
      priority: Priority.HIGH,
    });
    expect(feature.success).toBe(true);
    if (!feature.success) return;

    const task = createTask({
      featureId: feature.data.id,
      title: 'Task',
      summary: 'Task',
      priority: Priority.HIGH,
      complexity: 1,
    });
    expect(task.success).toBe(true);
    if (!task.success) return;

    const mol = createMolecule({
      projectId: project.data.id,
      name: 'Test Molecule',
      createdByTaskId: task.data.id,
    });
    expect(mol.success).toBe(true);
    if (!mol.success) return;

    const atom = createAtom({
      projectId: project.data.id,
      moleculeId: mol.data.id,
      name: 'Test Atom',
      paths: '["src/**/*.ts"]',
      createdByTaskId: task.data.id,
    });
    expect(atom.success).toBe(true);
    if (!atom.success) return;

    const changelog = appendChangelog({
      parentType: 'atom',
      parentId: atom.data.id,
      taskId: task.data.id,
      summary: 'Initial creation',
    });
    expect(changelog.success).toBe(true);

    const result = deleteProject(project.data.id, { cascade: true });

    expect(result.success).toBe(true);
    expect(getProject(project.data.id).success).toBe(false);
    expect(getMolecule(mol.data.id).success).toBe(false);
    expect(getAtom(atom.data.id).success).toBe(false);

    const remaining = db.query('SELECT * FROM graph_changelog WHERE parent_id = ?').all(atom.data.id);
    expect(remaining.length).toBe(0);
  });
});

describe('searchProjects', () => {
  it('should return all projects when no filters', () => {
    createProject({ name: 'Project 1', summary: 'Summary 1' });
    createProject({ name: 'Project 2', summary: 'Summary 2' });

    const result = searchProjects({});

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.length).toBe(2);
    }
  });

  it('should search by text query', () => {
    createProject({ name: 'Unique Project', summary: 'Summary' });
    createProject({ name: 'Another Project', summary: 'Summary' });

    const result = searchProjects({ query: 'unique' });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.length).toBe(1);
      expect(result.data[0]!.name).toBe('Unique Project');
    }
  });

  it('should filter by tags', () => {
    createProject({ name: 'Backend Project', summary: 'Summary', tags: ['backend', 'api'] });
    createProject({ name: 'Frontend Project', summary: 'Summary', tags: ['frontend', 'ui'] });

    const result = searchProjects({ tags: 'backend,api' });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.length).toBe(1);
      expect(result.data[0]!.name).toBe('Backend Project');
    }
  });

  it('should combine text query and tags filter', () => {
    createProject({ name: 'Unique Backend', summary: 'Summary', tags: ['backend'] });
    createProject({ name: 'Unique Frontend', summary: 'Summary', tags: ['frontend'] });
    createProject({ name: 'Other Backend', summary: 'Summary', tags: ['backend'] });

    const result = searchProjects({
      query: 'unique',
      tags: 'backend'
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.length).toBe(1);
      expect(result.data[0]!.name).toBe('Unique Backend');
    }
  });

  it('should respect limit parameter', () => {
    createProject({ name: 'Project 1', summary: 'Summary' });
    createProject({ name: 'Project 2', summary: 'Summary' });
    createProject({ name: 'Project 3', summary: 'Summary' });

    const result = searchProjects({ limit: 2 });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.length).toBe(2);
    }
  });

  it('should respect offset parameter', () => {
    createProject({ name: 'Project 1', summary: 'Summary' });
    createProject({ name: 'Project 2', summary: 'Summary' });
    createProject({ name: 'Project 3', summary: 'Summary' });

    const result = searchProjects({ limit: 1, offset: 1 });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.length).toBe(1);
    }
  });

  it('should order results by modified_at DESC', () => {
    const first = createProject({ name: 'First', summary: 'Summary' });
    const second = createProject({ name: 'Second', summary: 'Summary' });

    const result = searchProjects({});

    expect(result.success).toBe(true);
    if (result.success && first.success && second.success) {
      // Most recently modified should be first
      expect(result.data[0]!.id).toBe(second.data.id);
      expect(result.data[1]!.id).toBe(first.data.id);
    }
  });

  it('should return empty array when no matches', () => {
    createProject({ name: 'Project', summary: 'Summary' });

    const result = searchProjects({ query: 'nonexistent' });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.length).toBe(0);
    }
  });
});

describe('getProjectOverview', () => {
  it('should return project with empty task counts', () => {
    const created = createProject({
      name: 'Overview Project',
      summary: 'For overview'
    });

    expect(created.success).toBe(true);
    if (!created.success) return;

    const result = getProjectOverview(created.data.id);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.project.id).toBe(created.data.id);
      expect(result.data.taskCounts.total).toBe(0);
      expect(result.data.taskCounts.byStatus).toEqual({});
    }
  });

  it('should return task counts grouped by status', () => {
    const project = createProject({
      name: 'Overview Project',
      summary: 'Has tasks'
    });
    expect(project.success).toBe(true);
    if (!project.success) return;

    const feature = createFeature({
      projectId: project.data.id,
      name: 'Feature',
      summary: 'Has tasks',
      priority: Priority.HIGH
    });
    expect(feature.success).toBe(true);
    if (!feature.success) return;

    // Create tasks with different statuses (default is NEW)
    createTask({
      featureId: feature.data.id,
      title: 'Task 1',
      summary: 'New task',
      priority: Priority.HIGH,
      complexity: 3
    });
    createTask({
      featureId: feature.data.id,
      title: 'Task 2',
      summary: 'Another new task',
      priority: Priority.MEDIUM,
      complexity: 2
    });

    const result = getProjectOverview(project.data.id);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.project.id).toBe(project.data.id);
      expect(result.data.taskCounts.total).toBe(2);
      expect(result.data.taskCounts.byStatus['NEW']).toBe(2);
    }
  });

  it('should return error for non-existent project', () => {
    const result = getProjectOverview('non-existent-id');

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.code).toBe('NOT_FOUND');
    }
  });
});

describe('findProjectByExactName', () => {
  it('returns the single project as both match and candidate on exact match', () => {
    const p = createProject({ name: 'Payments', summary: 's' });
    if (!p.success) throw new Error(p.error);

    const res = findProjectByExactName('Payments');
    expect(res.success).toBe(true);
    if (!res.success) return;
    expect(res.data.match?.id).toBe(p.data.id);
    expect(res.data.candidates).toHaveLength(1);
    expect(res.data.candidates[0]!.id).toBe(p.data.id);
  });

  it('returns null match + empty candidates when no project has that name', () => {
    createProject({ name: 'Payments', summary: 's' });
    const res = findProjectByExactName('Missing');
    expect(res.success).toBe(true);
    if (!res.success) return;
    expect(res.data.match).toBeNull();
    expect(res.data.candidates).toEqual([]);
  });

  it('returns null match + all candidates when multiple projects share the name (deterministic order)', () => {
    const a = createProject({ name: 'Payments', summary: 'first' });
    const b = createProject({ name: 'Payments', summary: 'second' });
    if (!a.success || !b.success) throw new Error('seed failed');

    // Force timestamps so the created_at-asc ordering is observable directly,
    // and pick equal timestamps to also exercise the `id ASC` tie-break.
    db.run("UPDATE projects SET created_at = '2025-01-01T00:00:00.000Z' WHERE id = ?", [a.data.id]);
    db.run("UPDATE projects SET created_at = '2025-01-01T00:00:00.000Z' WHERE id = ?", [b.data.id]);

    const res = findProjectByExactName('Payments');
    expect(res.success).toBe(true);
    if (!res.success) return;
    expect(res.data.match).toBeNull();
    expect(res.data.candidates).toHaveLength(2);
    // Direct order assertion — NOT sorted. With identical created_at, id ASC
    // determines the order; the lexicographically-smaller id comes first.
    const [first, second] = [a.data.id, b.data.id].sort();
    expect(res.data.candidates[0]!.id).toBe(first!);
    expect(res.data.candidates[1]!.id).toBe(second!);
  });

  it('orders candidates by created_at ASC (older first) for distinct timestamps', () => {
    const a = createProject({ name: 'Payments', summary: 'first' });
    const b = createProject({ name: 'Payments', summary: 'second' });
    if (!a.success || !b.success) throw new Error('seed failed');
    // b is *older* than a — should appear first regardless of insert order.
    db.run("UPDATE projects SET created_at = '2030-01-01T00:00:00.000Z' WHERE id = ?", [a.data.id]);
    db.run("UPDATE projects SET created_at = '2000-01-01T00:00:00.000Z' WHERE id = ?", [b.data.id]);

    const res = findProjectByExactName('Payments');
    expect(res.success).toBe(true);
    if (!res.success) return;
    expect(res.data.candidates[0]!.id).toBe(b.data.id);
    expect(res.data.candidates[1]!.id).toBe(a.data.id);
  });

  it('is exact-match — case-sensitive, no partial', () => {
    createProject({ name: 'Payments', summary: 's' });

    const lower = findProjectByExactName('payments');
    expect(lower.success).toBe(true);
    if (lower.success) expect(lower.data.match).toBeNull();

    const partial = findProjectByExactName('Pay');
    expect(partial.success).toBe(true);
    if (partial.success) expect(partial.data.match).toBeNull();
  });

  it('rejects a blank name with VALIDATION_ERROR', () => {
    const res = findProjectByExactName('   ');
    expect(res.success).toBe(false);
    if (res.success) return;
    expect(res.code).toBe('VALIDATION_ERROR');
  });
});
