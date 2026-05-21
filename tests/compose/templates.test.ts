import { test, expect } from 'bun:test';
import { EntityType } from '../../src/domain/types';
import {
  createTemplate,
  addTemplateSection,
  disableTemplate,
  listTemplates,
  deleteTemplate,
} from '../../src/repos/templates';
import { resolveTemplate } from '../../src/compose/templates';

// These tests run against the REAL migrated temp DB (the bun:test preload preload):
// runMigrations() + initConfig() already ran. Verified fact (from BE source +
// empirical scratch check): the BE seeds ZERO built-in templates — the
// `templates` table is empty on a fresh home. So there is no seeded built-in
// data to "read"; instead each test ARRANGES its own fixtures through the BE's
// real createTemplate / addTemplateSection / disableTemplate repo functions and
// asserts the resolver reads them back via the real listTemplates / getTemplate
// path. The temp DB is shared across this file's tests, so the two "default
// pick" tests first clear pre-existing templates of the relevant entity type
// (real listTemplates + deleteTemplate; fixtures are non-protected, hence
// deletable) to stay deterministic and run-order independent. Still honest:
// real BE calls, real DB, no mocks.

// createTemplate enforces unique names process-wide and the temp DB is shared
// across this file's tests, so every fixture name must be unique.
let seq = 0;
function uniqueName(prefix: string): string {
  seq += 1;
  return `${prefix}-${seq}-${Date.now()}`;
}

// Delete every template targeting `targetEntityType` via the real BE repo, so
// a "first enabled built-in" / "no default" assertion is deterministic
// regardless of what sibling tests seeded earlier in this shared DB.
function clearTemplatesFor(targetEntityType: string): void {
  const listed = listTemplates({ targetEntityType });
  expect(listed.success).toBe(true);
  if (!listed.success) return;
  for (const t of listed.data) {
    const del = deleteTemplate(t.id);
    expect(del.success).toBe(true);
  }
}

function makeTemplate(opts: {
  name: string;
  targetEntityType: string;
  isBuiltIn?: boolean;
  tags?: string;
  withSections?: Array<{ title: string; isRequired?: boolean }>;
}) {
  const created = createTemplate({
    name: opts.name,
    description: `desc for ${opts.name}`,
    targetEntityType: opts.targetEntityType,
    isBuiltIn: opts.isBuiltIn ?? false,
    tags: opts.tags,
  });
  if (!created.success) throw new Error(`fixture createTemplate failed: ${created.error}`);
  const id = created.data.id;

  for (let i = 0; i < (opts.withSections?.length ?? 0); i++) {
    const s = opts.withSections![i]!;
    const added = addTemplateSection({
      templateId: id,
      title: s.title,
      usageDescription: `use ${s.title}`,
      contentSample: `sample ${s.title}`,
      isRequired: s.isRequired ?? false,
      ordinal: i,
    });
    if (!added.success) throw new Error(`fixture addTemplateSection failed: ${added.error}`);
  }
  return id;
}

test('explicit valid templateId -> resolves with ordered section definitions', () => {
  const name = uniqueName('explicit-valid-feature');
  const id = makeTemplate({
    name,
    targetEntityType: 'FEATURE',
    withSections: [
      { title: 'Overview', isRequired: true },
      { title: 'Acceptance Criteria', isRequired: false },
    ],
  });

  const res = resolveTemplate({ targetEntityType: EntityType.FEATURE, templateId: id });

  expect(res.success).toBe(true);
  if (!res.success) return;
  expect(res.templateId).toBe(id);
  expect(res.template.id).toBe(id);
  expect(res.template.name).toBe(name);
  expect(res.template.targetEntityType).toBe(EntityType.FEATURE);
  // Ordered by ordinal, each with title/isRequired/ordinal.
  expect(res.sections.map((s) => s.title)).toEqual(['Overview', 'Acceptance Criteria']);
  expect(res.sections.map((s) => s.ordinal)).toEqual([0, 1]);
  expect(res.sections.map((s) => s.isRequired)).toEqual([true, false]);
});

test('omitted templateId -> picks the enabled gui:default-tagged template for that entity type', () => {
  // Deterministic clean slate for TASK so the gui:default pick is unambiguous
  // regardless of test order.
  clearTemplatesFor('TASK');

  // Exactly one enabled gui:default-tagged template for TASK is the expected
  // pick. A non-gui:default template (even built-in), and a FEATURE-targeted
  // gui:default template, must NOT be chosen. (listTemplates filters tags via
  // a substring LIKE, so an unrelated tag containing other text must not
  // collide — the resolver scopes by targetEntityType + the gui:default tag.)
  const guiDefaultTask = uniqueName('gui-default-task');
  const builtInNoTag = uniqueName('builtin-no-tag-task');
  const otherTagTask = uniqueName('other-tag-task');
  const guiDefaultFeature = uniqueName('gui-default-feature');

  const expectedId = makeTemplate({
    name: guiDefaultTask,
    targetEntityType: 'TASK',
    tags: 'gui:default',
    withSections: [{ title: 'Plan', isRequired: true }],
  });
  // A built-in WITHOUT the gui:default tag must not be picked (the default
  // identification no longer keys on isBuiltIn).
  makeTemplate({ name: builtInNoTag, targetEntityType: 'TASK', isBuiltIn: true });
  // A different tag must not be picked.
  makeTemplate({ name: otherTagTask, targetEntityType: 'TASK', tags: 'something-else' });
  // A gui:default template for the WRONG entity type must not be picked.
  makeTemplate({ name: guiDefaultFeature, targetEntityType: 'FEATURE', tags: 'gui:default' });

  const res = resolveTemplate({ targetEntityType: EntityType.TASK });

  expect(res.success).toBe(true);
  if (!res.success) return;
  expect(res.templateId).toBe(expectedId);
  expect(res.template.name).toBe(guiDefaultTask);
  expect(res.template.tags.includes('gui:default')).toBe(true);
  expect(res.template.isEnabled).toBe(true);
  expect(res.template.targetEntityType).toBe(EntityType.TASK);
  expect(res.sections.map((s) => s.title)).toEqual(['Plan']);
});

test('unknown explicit templateId -> typed NOT_FOUND failure', () => {
  const res = resolveTemplate({
    targetEntityType: EntityType.FEATURE,
    templateId: 'does-not-exist-xyz',
  });

  expect(res.success).toBe(false);
  if (res.success) return;
  expect(res.reason).toBe('NOT_FOUND');
  expect(res.error).toBeTruthy();
});

test('disabled explicit templateId -> typed INVALID_BINDING failure (distinct from NOT_FOUND)', () => {
  const id = makeTemplate({
    name: uniqueName('disabled-feature'),
    targetEntityType: 'FEATURE',
  });
  const disabled = disableTemplate(id);
  expect(disabled.success).toBe(true);

  const res = resolveTemplate({ targetEntityType: EntityType.FEATURE, templateId: id });

  expect(res.success).toBe(false);
  if (res.success) return;
  expect(res.reason).toBe('INVALID_BINDING');
  expect(res.reason).not.toBe('NOT_FOUND');
  expect(res.error).toBeTruthy();
});

test('explicit templateId whose targetEntityType != requested -> typed INVALID_BINDING failure', () => {
  // Template targets TASK, but caller requests FEATURE.
  const id = makeTemplate({
    name: uniqueName('wrong-target-task'),
    targetEntityType: 'TASK',
  });

  const res = resolveTemplate({ targetEntityType: EntityType.FEATURE, templateId: id });

  expect(res.success).toBe(false);
  if (res.success) return;
  expect(res.reason).toBe('INVALID_BINDING');
  expect(res.error).toBeTruthy();
});

test('omitted templateId with no enabled gui:default template for the type -> typed NO_DEFAULT failure', () => {
  // Deterministic clean slate for FEATURE, then leave ONLY one DISABLED
  // gui:default template plus one ENABLED non-gui:default template. Neither
  // counts as a usable default (disabled gui:default is not selectable; an
  // enabled non-gui:default template is not the default), so the resolver
  // must return NO_DEFAULT.
  clearTemplatesFor('FEATURE');

  const disabledId = makeTemplate({
    name: uniqueName('only-disabled-gui-default-feature'),
    targetEntityType: 'FEATURE',
    tags: 'gui:default',
  });
  const disabled = disableTemplate(disabledId);
  expect(disabled.success).toBe(true);

  // An enabled FEATURE template WITHOUT the gui:default tag must not satisfy
  // the default — proves the pick keys on the tag, not mere existence.
  makeTemplate({
    name: uniqueName('enabled-untagged-feature'),
    targetEntityType: 'FEATURE',
  });

  const res = resolveTemplate({ targetEntityType: EntityType.FEATURE });

  expect(res.success).toBe(false);
  if (res.success) return;
  expect(res.reason).toBe('NO_DEFAULT');
  expect(res.error).toBeTruthy();
});
