// Read-only template resolution helper (Phase 1 spike, Task 1.2).
//
// Resolves which template (and its ordered section definitions) a compose
// operation should use, per the plan's Resolved Decision 1 binding rules:
//
//   - Explicit templateId: it MUST exist, MUST be enabled, and MUST target the
//     requested entity type. Any failure is a typed failure the caller (Task
//     1.4) maps to a BAD_TEMPLATE 422. "Not found" is distinguished from
//     "disabled / wrong target" because the caller needs the reason.
//   - Omitted templateId: pick the enabled GUI-owned default template for that
//     target entity type — the template tagged `gui:default` (seeded by
//     Task 1.2b's ensureDefaultTemplates()). listTemplates orders by name, so
//     among any matches "first" is the alphabetically-first name. If none
//     exists -> typed NO_DEFAULT failure.
//
// This helper is strictly READ-ONLY: it never creates entities, applies a
// template, or fills sections (that is Task 1.4). No transaction is needed
// because getTemplate/listTemplates only read. YAGNI: resolution only.

import {
  getTemplate,
  listTemplates,
} from '../repos/templates';
import { GUI_DEFAULT_TAG } from './constants';
import { EntityType } from '../domain/types';
import type {
  Template,
  TemplateSection,
} from '../domain/types';

// A compose target is only ever a FEATURE or a TASK (the only entity types the
// compose seam creates). PROJECT/TEMPLATE/SECTION are not valid inputs.
export type ResolveTargetEntityType = EntityType.FEATURE | EntityType.TASK;

export interface ResolveTemplateInput {
  targetEntityType: ResolveTargetEntityType;
  /** Optional explicit template id. Omit to use the GUI-owned `gui:default` template. */
  templateId?: string;
}

export type ResolveTemplateFailureReason =
  // Explicit templateId was given but no such template exists.
  | 'NOT_FOUND'
  // Explicit template exists but is disabled OR targets a different entity
  // type than requested. The caller cannot use it.
  | 'INVALID_BINDING'
  // No explicit templateId and no enabled `gui:default`-tagged template exists
  // for the requested entity type.
  | 'NO_DEFAULT';

export type ResolveTemplateResult =
  | {
      success: true;
      /** The resolved template id (caller needs it for `templateIdsUsed`). */
      templateId: string;
      template: Template;
      /** Ordered (by ordinal) section definitions of the resolved template. */
      sections: TemplateSection[];
    }
  | {
      success: false;
      reason: ResolveTemplateFailureReason;
      error: string;
    };

export function resolveTemplate(
  input: ResolveTemplateInput
): ResolveTemplateResult {
  const { targetEntityType, templateId } = input;

  if (templateId !== undefined) {
    return resolveExplicit(templateId, targetEntityType);
  }
  return resolveDefault(targetEntityType);
}

function resolveExplicit(
  templateId: string,
  targetEntityType: ResolveTargetEntityType
): ResolveTemplateResult {
  const got = getTemplate(templateId, true);
  if (!got.success) {
    // getTemplate returns code 'NOTFOUNDERROR' when the id does not exist and
    // 'VALIDATIONERROR' for a blank id; either way the explicit id cannot be
    // resolved, which the caller maps to BAD_TEMPLATE. Surface it as NOT_FOUND
    // so it is distinct from the disabled / wrong-target case below.
    return {
      success: false,
      reason: 'NOT_FOUND',
      error: got.error,
    };
  }

  const { template } = got.data;

  if (!template.isEnabled) {
    return {
      success: false,
      reason: 'INVALID_BINDING',
      error: `Template ${templateId} is disabled`,
    };
  }

  if (template.targetEntityType !== targetEntityType) {
    return {
      success: false,
      reason: 'INVALID_BINDING',
      error: `Template ${templateId} targets ${template.targetEntityType}, not ${targetEntityType}`,
    };
  }

  return {
    success: true,
    templateId: template.id,
    template,
    sections: got.data.sections ?? [],
  };
}

function resolveDefault(
  targetEntityType: ResolveTargetEntityType
): ResolveTemplateResult {
  // The GUI-owned default is the enabled template tagged `gui:default` for
  // this entity type (seeded by Task 1.2b's ensureDefaultTemplates()).
  // listTemplates filters `tags` via a substring LIKE and orders by name, so
  // the first matching row is the alphabetically-first enabled gui:default
  // template for this entity type. We still verify the tag substring on the
  // chosen row (a defensive exact-membership check on the CSV tag string).
  const listed = listTemplates({
    targetEntityType,
    isEnabled: true,
    tags: GUI_DEFAULT_TAG,
  });
  if (!listed.success) {
    return {
      success: false,
      reason: 'NO_DEFAULT',
      error: listed.error,
    };
  }

  const first = listed.data.find((t) => t.tags.includes(GUI_DEFAULT_TAG));
  if (!first) {
    return {
      success: false,
      reason: 'NO_DEFAULT',
      error: `No enabled ${GUI_DEFAULT_TAG} template for ${targetEntityType}`,
    };
  }

  // listTemplates does not return sections; fetch them for the chosen template.
  const got = getTemplate(first.id, true);
  if (!got.success) {
    return {
      success: false,
      reason: 'NO_DEFAULT',
      error: got.error,
    };
  }

  return {
    success: true,
    templateId: got.data.template.id,
    template: got.data.template,
    sections: got.data.sections ?? [],
  };
}
