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
