import { test, expect } from 'bun:test';
import { EntityType, ContentFormat } from '../../src/domain/types';
import {
  listTemplates,
  getTemplate,
} from '../../src/repos/templates';
import { ensureDefaultTemplates } from '../../src/compose/ensure-defaults';
import {
  GUI_DEFAULT_TAG,
  GUI_DEFAULT_STORY_NAME,
  GUI_DEFAULT_TASK_NAME,
} from '../../src/compose/constants';
import { resolveTemplate } from '../../src/compose/templates';

// Runs against the REAL migrated temp DB (the bun:test preload preload:
// runMigrations() + initConfig()). Verified fact (BE source + migration SQL):
// the BE seeds ZERO templates — 001_v3_schema.sql only CREATEs the templates /
// template_sections tables, there is no seed INSERT, and the only
// `INSERT INTO templates` in BE src is inside the createTemplate repo fn. So a
// fresh home has an empty templates table and the composition layer must
// guarantee the canonical defaults. No mocks: real BE repos, real DB.
//
// This temp DB is shared with sibling compose tests, so the assertions here are
// written to be order-independent: they assert on the specific gui:default
// templates by reserved name, never on global template counts.

// The exact intended Story sections, in order.
const EXPECTED_STORY_SECTIONS: Array<{
  title: string;
  ordinal: number;
  isRequired: boolean;
}> = [
  { title: 'Problem', ordinal: 0, isRequired: true },
  { title: 'Implementation Plan', ordinal: 1, isRequired: true },
  { title: 'Context Files', ordinal: 2, isRequired: false },
];

// The exact intended Task sections, in order.
const EXPECTED_TASK_SECTIONS: Array<{
  title: string;
  ordinal: number;
  isRequired: boolean;
}> = [
  { title: 'Implementation Plan', ordinal: 0, isRequired: true },
  { title: 'Context Files', ordinal: 1, isRequired: true },
  { title: 'Verification', ordinal: 2, isRequired: true },
  { title: 'Dependencies and Constraints', ordinal: 3, isRequired: false },
  { title: 'Recommended Agent', ordinal: 4, isRequired: false },
];

function findGuiDefault(targetEntityType: string, reservedName: string) {
  const listed = listTemplates({ targetEntityType, isEnabled: true });
  expect(listed.success).toBe(true);
  if (!listed.success) throw new Error('listTemplates failed');
  const matches = listed.data.filter(
    (t) => t.name === reservedName && t.tags.includes(GUI_DEFAULT_TAG)
  );
  return matches;
}

test('first ensureDefaultTemplates() call creates the Story (FEATURE) gui:default template with exactly the ordered required sections', () => {
  const res = ensureDefaultTemplates();
  expect(res.success).toBe(true);

  const matches = findGuiDefault('FEATURE', GUI_DEFAULT_STORY_NAME);
  expect(matches.length).toBe(1);
  const story = matches[0]!;
  expect(story.targetEntityType).toBe(EntityType.FEATURE);
  expect(story.isEnabled).toBe(true);
  expect(story.tags.includes(GUI_DEFAULT_TAG)).toBe(true);

  const got = getTemplate(story.id, true);
  expect(got.success).toBe(true);
  if (!got.success) return;
  const sections = got.data.sections ?? [];
  expect(sections.map((s) => s.title)).toEqual(
    EXPECTED_STORY_SECTIONS.map((s) => s.title)
  );
  expect(sections.map((s) => s.ordinal)).toEqual(
    EXPECTED_STORY_SECTIONS.map((s) => s.ordinal)
  );
  expect(sections.map((s) => s.isRequired)).toEqual(
    EXPECTED_STORY_SECTIONS.map((s) => s.isRequired)
  );
  // Canonical content contract: plain text only.
  for (const s of sections) {
    expect(s.contentFormat).toBe(ContentFormat.PLAIN_TEXT);
    expect(s.usageDescription.trim().length).toBeGreaterThan(0);
  }
});

test('first ensureDefaultTemplates() call creates the Task (TASK) gui:default template with exactly the ordered required sections', () => {
  const res = ensureDefaultTemplates();
  expect(res.success).toBe(true);

  const matches = findGuiDefault('TASK', GUI_DEFAULT_TASK_NAME);
  expect(matches.length).toBe(1);
  const taskTpl = matches[0]!;
  expect(taskTpl.targetEntityType).toBe(EntityType.TASK);
  expect(taskTpl.isEnabled).toBe(true);
  expect(taskTpl.tags.includes(GUI_DEFAULT_TAG)).toBe(true);

  const got = getTemplate(taskTpl.id, true);
  expect(got.success).toBe(true);
  if (!got.success) return;
  const sections = got.data.sections ?? [];
  expect(sections.map((s) => s.title)).toEqual(
    EXPECTED_TASK_SECTIONS.map((s) => s.title)
  );
  expect(sections.map((s) => s.ordinal)).toEqual(
    EXPECTED_TASK_SECTIONS.map((s) => s.ordinal)
  );
  expect(sections.map((s) => s.isRequired)).toEqual(
    EXPECTED_TASK_SECTIONS.map((s) => s.isRequired)
  );
  for (const s of sections) {
    expect(s.contentFormat).toBe(ContentFormat.PLAIN_TEXT);
    expect(s.usageDescription.trim().length).toBeGreaterThan(0);
  }
});

test('ensureDefaultTemplates() is idempotent: a second call is a no-op (same ids, same section counts, no duplicates)', () => {
  // First ensure (may already have run via earlier tests on the shared DB —
  // that is exactly the idempotency contract under test).
  expect(ensureDefaultTemplates().success).toBe(true);

  const storyBefore = findGuiDefault('FEATURE', GUI_DEFAULT_STORY_NAME);
  const taskBefore = findGuiDefault('TASK', GUI_DEFAULT_TASK_NAME);
  expect(storyBefore.length).toBe(1);
  expect(taskBefore.length).toBe(1);
  const storyId = storyBefore[0]!.id;
  const taskId = taskBefore[0]!.id;
  const storyGotBefore = getTemplate(storyId, true);
  const taskGotBefore = getTemplate(taskId, true);
  expect(storyGotBefore.success).toBe(true);
  expect(taskGotBefore.success).toBe(true);
  if (!storyGotBefore.success || !taskGotBefore.success) return;
  const storySectionsBefore = storyGotBefore.data.sections?.length;
  const taskSectionsBefore = taskGotBefore.data.sections?.length;

  // Call again — must be a pure no-op.
  expect(ensureDefaultTemplates().success).toBe(true);
  expect(ensureDefaultTemplates().success).toBe(true);

  const storyAfter = findGuiDefault('FEATURE', GUI_DEFAULT_STORY_NAME);
  const taskAfter = findGuiDefault('TASK', GUI_DEFAULT_TASK_NAME);
  // No duplicates.
  expect(storyAfter.length).toBe(1);
  expect(taskAfter.length).toBe(1);
  // Same template ids.
  expect(storyAfter[0]!.id).toBe(storyId);
  expect(taskAfter[0]!.id).toBe(taskId);
  // Same section counts (no section churn).
  const storyGot = getTemplate(storyId, true);
  const taskGot = getTemplate(taskId, true);
  expect(storyGot.success).toBe(true);
  expect(taskGot.success).toBe(true);
  if (!storyGot.success || !taskGot.success) return;
  expect(storyGot.data.sections?.length).toBe(EXPECTED_STORY_SECTIONS.length);
  expect(taskGot.data.sections?.length).toBe(EXPECTED_TASK_SECTIONS.length);
  expect(storyGot.data.sections?.length).toBe(storySectionsBefore);
  expect(taskGot.data.sections?.length).toBe(taskSectionsBefore);
});

test('after ensure, resolveTemplate({FEATURE}) with no templateId returns the gui:default Story template with its sections', () => {
  expect(ensureDefaultTemplates().success).toBe(true);

  const res = resolveTemplate({ targetEntityType: EntityType.FEATURE });
  expect(res.success).toBe(true);
  if (!res.success) return;
  expect(res.template.name).toBe(GUI_DEFAULT_STORY_NAME);
  expect(res.template.tags.includes(GUI_DEFAULT_TAG)).toBe(true);
  expect(res.template.targetEntityType).toBe(EntityType.FEATURE);
  expect(res.template.isEnabled).toBe(true);
  expect(res.sections.map((s) => s.title)).toEqual(
    EXPECTED_STORY_SECTIONS.map((s) => s.title)
  );
  expect(res.sections.map((s) => s.isRequired)).toEqual(
    EXPECTED_STORY_SECTIONS.map((s) => s.isRequired)
  );
});

test('after ensure, resolveTemplate({TASK}) with no templateId returns the gui:default Task template with its sections', () => {
  expect(ensureDefaultTemplates().success).toBe(true);

  const res = resolveTemplate({ targetEntityType: EntityType.TASK });
  expect(res.success).toBe(true);
  if (!res.success) return;
  expect(res.template.name).toBe(GUI_DEFAULT_TASK_NAME);
  expect(res.template.tags.includes(GUI_DEFAULT_TAG)).toBe(true);
  expect(res.template.targetEntityType).toBe(EntityType.TASK);
  expect(res.template.isEnabled).toBe(true);
  expect(res.sections.map((s) => s.title)).toEqual(
    EXPECTED_TASK_SECTIONS.map((s) => s.title)
  );
  expect(res.sections.map((s) => s.isRequired)).toEqual(
    EXPECTED_TASK_SECTIONS.map((s) => s.isRequired)
  );
});
