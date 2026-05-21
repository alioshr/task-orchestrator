// GUI-owned canonical default templates (Phase 1 spike, Task 1.2b).
//
// Verified fact: the BE seeds ZERO templates. 001_v3_schema.sql only CREATEs
// the `templates` / `template_sections` tables; there is no seed INSERT, and
// the only `INSERT INTO templates` in BE src lives inside the createTemplate
// repo function. Templates are user-created runtime data. So the composition
// layer must guarantee a default Story (FEATURE) and Task (TASK) template
// exist before any compose operation that omits an explicit templateId.
//
// `ensureDefaultTemplates()` is idempotent and runs on every server boot (and
// in tests). It NEVER edits the BE — it only uses the public createTemplate /
// addTemplateSection repo functions.
//
// Idempotency key: a default is "present" iff an ENABLED template with the
// reserved name AND the `gui:default` tag for that targetEntityType already
// exists. If present, this function does nothing for it (no duplicate, no
// section churn). YAGNI: presence-only — no versioning / upgrade / repair of
// pre-existing templates.
//
// A disabled template holding a reserved name is treated as absent; the BE's
// UNIQUE(name) constraint then makes ensure fail (not duplicate) — the reserved
// name is reserved.

import {
  listTemplates,
  createTemplate,
  addTemplateSection,
} from '../repos/templates';
import { transaction } from '../db/client';
import { EntityType, ContentFormat } from '../domain/types';
import {
  GUI_DEFAULT_TAG,
  GUI_DEFAULT_STORY_NAME,
  GUI_DEFAULT_TASK_NAME,
} from './constants';

interface SectionSpec {
  title: string;
  usageDescription: string;
  isRequired: boolean;
}

interface TemplateSpec {
  name: string;
  description: string;
  targetEntityType: EntityType.FEATURE | EntityType.TASK;
  sections: SectionSpec[];
}

// Canonical content. contentFormat is PLAIN_TEXT for every section; the
// contentSample is plain text only; usageDescription is one concise sentence.
const STORY_SPEC: TemplateSpec = {
  name: GUI_DEFAULT_STORY_NAME,
  description:
    'Canonical GUI default Story template: states the problem, the plan to solve it, and the files in scope.',
  targetEntityType: EntityType.FEATURE,
  sections: [
    {
      title: 'Problem',
      usageDescription:
        'State the user-facing problem this story solves and why it matters.',
      isRequired: true,
    },
    {
      title: 'Implementation Plan',
      usageDescription:
        'Describe the step-by-step approach to deliver this story.',
      isRequired: true,
    },
    {
      title: 'Context Files',
      usageDescription:
        'List the files and modules expected to be read or changed for this story.',
      isRequired: false,
    },
  ],
};

const TASK_SPEC: TemplateSpec = {
  name: GUI_DEFAULT_TASK_NAME,
  description:
    'Canonical GUI default Task template: the plan, the context, how to verify, and any constraints or agent guidance.',
  targetEntityType: EntityType.TASK,
  sections: [
    {
      title: 'Implementation Plan',
      usageDescription:
        'Describe the concrete steps required to complete this task.',
      isRequired: true,
    },
    {
      title: 'Context Files',
      usageDescription:
        'List the specific files and modules this task must read or modify.',
      isRequired: true,
    },
    {
      title: 'Verification',
      usageDescription:
        'Define the exact commands or checks that prove this task is done.',
      isRequired: true,
    },
    {
      title: 'Dependencies and Constraints',
      usageDescription:
        'Note any blocking dependencies, ordering, or constraints that limit how this task is done.',
      isRequired: false,
    },
    {
      title: 'Recommended Agent',
      usageDescription:
        'Suggest which agent or skill is best suited to execute this task.',
      isRequired: false,
    },
  ],
};

const SPECS: TemplateSpec[] = [STORY_SPEC, TASK_SPEC];

export type EnsureDefaultsResult =
  | { success: true }
  | { success: false; error: string };

// True iff an enabled template with this exact reserved name AND the
// gui:default tag already exists for this entity type. listTemplates filters
// `tags` via a substring LIKE, so it is a candidate filter only; the exact
// name match is what makes this a precise presence check (and tolerant of an
// unrelated template that merely contains the tag substring).
//
// A list/DB failure aborts ensure with the TRUE cause (thrown here, converted
// by ensureDefaultTemplates's try/catch into a typed { success:false } whose
// error names the list failure). It must NOT be swallowed as "not present":
// doing so would fall through to createTemplate and surface a misleading
// DUPLICATE_NAME if the template actually already exists. No duplicate is ever
// created on this path because the BE enforces UNIQUE(name) regardless.
//
// Defensive note: the !listed.success branch is not unit-tested. The only real
// (no-mock) way to force it is closing/locking the shared BE db handle, which
// is process-global state shared with sibling compose tests and would
// destabilize the rest of the suite; a mock-based test is forbidden here. The
// existing idempotency tests prove the success path has no regression.
function isPresent(spec: TemplateSpec): boolean {
  const listed = listTemplates({
    targetEntityType: spec.targetEntityType,
    isEnabled: true,
    tags: GUI_DEFAULT_TAG,
  });
  if (!listed.success) {
    throw new Error(
      `ensureDefaultTemplates: listTemplates(${spec.targetEntityType}) failed: ${listed.error}`
    );
  }
  return listed.data.some(
    (t) => t.name === spec.name && t.tags.includes(GUI_DEFAULT_TAG)
  );
}

// Create one template plus all its sections atomically. createTemplate and
// addTemplateSection each open their own (savepoint) transaction; the outer
// transaction() makes the whole template+sections build a single unit so a
// half-built template can never persist.
function createOne(spec: TemplateSpec): void {
  transaction(() => {
    const created = createTemplate({
      name: spec.name,
      description: spec.description,
      targetEntityType: spec.targetEntityType,
      tags: GUI_DEFAULT_TAG,
    });
    if (!created.success) {
      throw new Error(
        `ensureDefaultTemplates: createTemplate(${spec.name}) failed: ${created.error}`
      );
    }
    const templateId = created.data.id;

    spec.sections.forEach((section, index) => {
      const added = addTemplateSection({
        templateId,
        title: section.title,
        usageDescription: section.usageDescription,
        contentSample: section.title,
        contentFormat: ContentFormat.PLAIN_TEXT,
        isRequired: section.isRequired,
        ordinal: index,
      });
      if (!added.success) {
        throw new Error(
          `ensureDefaultTemplates: addTemplateSection(${spec.name}/${section.title}) failed: ${added.error}`
        );
      }
    });
  });
}

/**
 * Idempotently ensure the canonical GUI default Story (FEATURE) and Task
 * (TASK) templates exist. Safe to call on every server boot and in tests:
 * after the first successful call, subsequent calls are pure no-ops (same
 * template ids, same section counts, no duplicates).
 */
export function ensureDefaultTemplates(): EnsureDefaultsResult {
  try {
    for (const spec of SPECS) {
      if (isPresent(spec)) continue;
      createOne(spec);
    }
    return { success: true };
  } catch (error) {
    return { success: false, error: (error as Error).message };
  }
}
