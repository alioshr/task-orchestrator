/**
 * P2.a agent-facing HTTP contracts.
 *
 * Reuses Phase 1's envelope shape (success/failure discriminated union) and
 * extends the failure-code set with the lifecycle + discovery codes that
 * P2.a introduces.
 *
 * Lifecycle request bodies are pinned here so endpoint adapters and the thin
 * skill see the same canonical shape, with the design contract:
 *   - start    : bodyless. Server fetches the current version and advances.
 *   - complete : bodyless. Single advance step toward terminal (matches the
 *                former MCP `advance` semantics — locked 2026-05-19).
 *   - block    : { reason: string, blockedBy?: string[] }. `reason` is
 *                ALWAYS required (mapped to BE blockedReason). If `blockedBy`
 *                is omitted, the BE call uses 'NO_OP' (reason is mandatory
 *                for NO_OP at the BE layer — enforced by the contract here).
 */

export type P2aFailureCode =
  // Phase 1 (shared)
  | 'MISSING_FIELD'
  | 'BAD_TEMPLATE'
  | 'INVALID_DEPENDENCY'
  | 'UNKNOWN_SECTION'
  | 'MISSING_REQUIRED_SECTION'
  | 'INTERNAL'
  // P2.a (new)
  | 'VALIDATION_ERROR'
  | 'NOT_FOUND'
  | 'AMBIGUOUS_PROJECT'
  | 'ILLEGAL_TRANSITION'
  | 'TASK_TERMINAL'
  | 'TASK_BLOCKED';

export interface P2aSuccess<T> {
  success: true;
  data: T;
}

export interface P2aFailure {
  success: false;
  code: P2aFailureCode;
  error: string;
  details?: Record<string, unknown>;
}

export type P2aEnvelope<T> = P2aSuccess<T> | P2aFailure;

// ---------------------------------------------------------------------------
// Lifecycle request bodies
// ---------------------------------------------------------------------------

/** start / complete are bodyless — the body is ignored when present. */
export type LifecycleStartBody = Record<string, never>;
export type LifecycleCompleteBody = Record<string, never>;

export interface LifecycleBlockBody {
  /** Required. Mapped to BE `blockedReason`. */
  reason: string;
  /** Optional. If omitted, the endpoint sends `blockedBy: 'NO_OP'` to the BE. */
  blockedBy?: string[];
}
