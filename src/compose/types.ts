// Shared compose-story contract types (Phase 1 spike, Task 1.4).
//
// WHY this module exists (FIX #1 — structural Phase-A purity): Phase A
// (validate-story.ts) and Phase B (story.ts) must share the input/result/
// failure types, but validate-story.ts MUST NOT transitively import any BE
// write symbol. story.ts imports BE writes; if the shared types lived there,
// validate-story.ts importing them would create a write-import path. Putting
// the pure contract here lets BOTH import it with zero BE writes pulled in.
//
// This module imports ONLY read-only BE domain *type* declarations (Feature /
// Task — `import type`, erased at compile time, no runtime/write code).

import type { Feature, Task } from '../domain/types';

// ---------------------------------------------------------------------------
// Public input / output contract (mirrors the plan's endpoint body)
// ---------------------------------------------------------------------------

export interface ComposeStoryInput {
  projectId: string;
  /** Optional explicit template ids; omit to use the `gui:default` templates. */
  templateIds?: { feature?: string; task?: string };
  story: {
    name: string;
    summary: string;
    priority: string;
    sections: Record<string, string>;
  };
  tasks: Array<{
    title: string;
    summary: string;
    priority: string;
    complexity: number;
    sections: Record<string, string>;
  }>;
  dependencies?: Array<{
    fromTaskIndex: number;
    toTaskIndex: number;
    type: 'BLOCKS';
  }>;
}

/** Optional template sections that were not supplied (recorded, not an error). */
export interface SectionsLeftEmpty {
  feature: string[];
  /** Keyed by stringified task index, e.g. {"0":["Recommended Agent"]}. */
  task: Record<string, string[]>;
}

export interface ComposeStorySuccess {
  success: true;
  data: {
    feature: Feature;
    tasks: Task[]; // in input order
    templateIdsUsed: { feature: string; task: string };
    sectionsLeftEmpty: SectionsLeftEmpty;
  };
}

/**
 * Validation failure codes Task 1.5 maps to HTTP 422:
 *   MISSING_FIELD | BAD_TEMPLATE | INVALID_DEPENDENCY | UNKNOWN_SECTION |
 *   MISSING_REQUIRED_SECTION  -> 422 ; INTERNAL -> 500.
 * `INVALID_DEPENDENCY` covers the three STRUCTURAL dependency faults (wrong
 * `type`, out-of-range/non-integer index, `from === to`); a genuinely-absent
 * required field stays `MISSING_FIELD`.
 */
export type ComposeStoryFailureCode =
  | 'MISSING_FIELD'
  | 'BAD_TEMPLATE'
  | 'INVALID_DEPENDENCY'
  | 'UNKNOWN_SECTION'
  | 'MISSING_REQUIRED_SECTION';

export interface ComposeStoryFailureDetails {
  entity?: 'feature' | 'task';
  taskIndex?: number;
  unknownSectionKeys?: string[];
  allowedSectionTitles?: string[];
  missingRequiredSections?: string[];
}

export interface ComposeStoryValidationFailure {
  success: false;
  code: ComposeStoryFailureCode;
  error: string;
  details?: ComposeStoryFailureDetails;
}

/** Unexpected/internal failure; Task 1.5 maps `INTERNAL` to HTTP 500. */
export interface ComposeStoryInternalFailure {
  success: false;
  code: 'INTERNAL';
  error: string;
}

export type ComposeStoryFailure =
  | ComposeStoryValidationFailure
  | ComposeStoryInternalFailure;

export type ComposeStoryResult = ComposeStorySuccess | ComposeStoryFailure;

// A fully-validated, ready-to-write plan for one entity: which created sections
// to fill with what content, plus the template sections left empty.
export interface EntityPlan {
  templateId: string;
  /** title -> provided content (only titles that exist in the template). */
  fills: Record<string, string>;
  /**
   * Any template section NOT in `fills`, in template ordinal order. (Required
   * sections are provably always filled — Phase A rejects a blank required
   * section before planning — so only optional/blank-optional sections ever
   * appear here.)
   */
  leftEmpty: string[];
}

/** The complete validated, write-ready plan produced by Phase A. */
export interface StoryPlan {
  feature: EntityPlan;
  /** Per-task plans, parallel to `ComposeStoryInput.tasks` (input order). */
  tasks: EntityPlan[];
  templateIdsUsed: { feature: string; task: string };
}
