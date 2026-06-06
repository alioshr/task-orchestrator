// CLI error model. The orchestrator is a BE API, so the CLI surfaces proper
// errors: a human-readable message, the API's machine `code` when present, and
// a meaningful process exit code for scripting/agent control flow.

export const ExitCode = {
  OK: 0,
  /** Unexpected/uncategorized failure. */
  GENERIC: 1,
  /** Bad invocation: unknown command, missing/invalid flags. */
  USAGE: 2,
  /** No daemon running (and the command needs one). */
  DAEMON_DOWN: 3,
  /** The daemon answered with an error envelope or non-2xx status. */
  API: 4,
} as const;

export type ExitCodeValue = (typeof ExitCode)[keyof typeof ExitCode];

export class CliError extends Error {
  readonly exitCode: ExitCodeValue;
  /** The API's machine-readable code (e.g. MISSING_FIELD, CONFLICT), if any. */
  readonly code?: string;

  constructor(message: string, exitCode: ExitCodeValue = ExitCode.GENERIC, code?: string) {
    super(message);
    this.name = 'CliError';
    this.exitCode = exitCode;
    this.code = code;
  }
}
