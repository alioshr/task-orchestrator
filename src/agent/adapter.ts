/**
 * BE Result.err -> P2.a envelope mapping. Centralizes the code+status
 * translation so every P2.a endpoint produces consistent typed failures.
 *
 * Locked mapping (2026-05-19, see design plan P2.a contract clarifications):
 *   BE NOT_FOUND           -> 422 NOT_FOUND
 *   BE BLOCKED             -> 422 TASK_BLOCKED
 *   BE INVALID_OPERATION   -> 422 TASK_TERMINAL  if message names a terminal state
 *                          -> 422 ILLEGAL_TRANSITION otherwise
 *   BE VALIDATION_ERROR    -> 422 VALIDATION_ERROR
 *   BE CONFLICT            -> 500 INTERNAL   (server-side version retry should
 *                                             prevent this; leakage = a bug)
 *   BE INTERNAL_ERROR / other / missing -> 500 INTERNAL
 */
export type {
  P2aFailureCode,
  P2aSuccess,
  P2aFailure,
  P2aEnvelope,
  LifecycleStartBody,
  LifecycleCompleteBody,
  LifecycleBlockBody,
} from './contracts';

import type { P2aFailureCode } from './contracts';

export interface MappedFailure {
  code: P2aFailureCode;
  status: 422 | 500;
  error: string;
}

export function mapBeFailure(input: {
  beCode?: string;
  beError: string;
}): MappedFailure {
  const { beCode, beError } = input;

  switch (beCode) {
    case 'NOT_FOUND':
      return { code: 'NOT_FOUND', status: 422, error: beError };

    case 'BLOCKED':
      return { code: 'TASK_BLOCKED', status: 422, error: beError };

    case 'INVALID_OPERATION': {
      // The BE emits two flavors of INVALID_OPERATION from the lifecycle
      // services: "Cannot advance: ${type} is in terminal state X" (a final
      // state) and "Cannot advance: no next state from X" (no transition
      // defined). Surface the terminal case distinctly so the agent can tell
      // "done forever" from "transition not currently allowed."
      const code: P2aFailureCode = /terminal state/i.test(beError)
        ? 'TASK_TERMINAL'
        : 'ILLEGAL_TRANSITION';
      return { code, status: 422, error: beError };
    }

    case 'VALIDATION_ERROR':
      return { code: 'VALIDATION_ERROR', status: 422, error: beError };

    case 'CONFLICT':
    case 'INTERNAL_ERROR':
    default:
      return { code: 'INTERNAL', status: 500, error: beError };
  }
}
