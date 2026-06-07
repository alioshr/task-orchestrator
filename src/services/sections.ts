// Human-client section-body editing. Sections are template-instantiated rows
// (created by stories:plan) carrying their own id/version; this service updates
// their CONTENT by title — the human edits a card by section heading, never by
// section id. Title -> new content; titles with no matching section are reported
// as `unknown` rather than erroring (the card may carry a stale heading). The
// whole batch runs in one transaction so a mid-batch failure rolls back.

import { getSections, updateSectionText } from '../repos/sections';
import { transaction } from '../db/client';
import { ok, err } from '../repos/base';
import { EntityType } from '../domain/types';
import type { Result } from '../domain/types';

export interface UpdateSectionsOutcome {
  /** Section titles whose content was changed. */
  updated: string[];
  /** Provided titles that matched no existing section (ignored). */
  unknown: string[];
}

export function updateEntitySections(
  containerType: 'task' | 'feature',
  entityId: string,
  contents: Record<string, string>
): Result<UpdateSectionsOutcome> {
  try {
    const entityType = containerType === 'task' ? EntityType.TASK : EntityType.FEATURE;

    const result = transaction(() => {
      const got = getSections(entityId, entityType);
      if (!got.success) {
        return { error: got.error, code: got.code };
      }
      const byTitle = new Map(got.data.map(s => [s.title, s]));

      const updated: string[] = [];
      const unknown: string[] = [];
      for (const [title, content] of Object.entries(contents)) {
        const section = byTitle.get(title);
        if (!section) {
          unknown.push(title);
          continue;
        }
        // Skip a no-op edit so we neither bump the version nor risk a conflict.
        if (section.content === content) {
          continue;
        }
        const upd = updateSectionText(section.id, content, section.version);
        if (!upd.success) {
          return { error: upd.error, code: upd.code };
        }
        updated.push(title);
      }
      return { success: true as const, updated, unknown };
    });

    if ('error' in result) {
      return err(result.error!, result.code);
    }
    return ok({ updated: result.updated, unknown: result.unknown });
  } catch (error: any) {
    return err(error?.message || 'Internal error', 'INTERNAL_ERROR');
  }
}
