// Thin HTTP client to the running daemon. The CLI is a CLIENT of the same HTTP
// API the GUI uses — it never opens SQLite itself, which is what preserves the
// single-writer singleton. Every forwarder command goes through request().

import { getDaemon } from './daemon';
import { CliError, ExitCode } from './errors';

/**
 * Pure envelope unwrap: success → data; failure or non-2xx → CliError carrying
 * the API's message + code. Separated from the network call so it is unit
 * testable.
 */
export function unwrapEnvelope(status: number, json: unknown): unknown {
  const body = json as { success?: boolean; data?: unknown; error?: string; code?: string };
  if (body && body.success === true) {
    return body.data;
  }
  const message = body?.error || `HTTP ${status}`;
  throw new CliError(message, ExitCode.API, body?.code);
}

/** Resolve the base URL of the running daemon, or fail with a clear hint. */
export function baseUrl(home: string): string {
  const daemon = getDaemon(home);
  if (!daemon) {
    throw new CliError(
      "Daemon is not running. Start it with: orchestrator start",
      ExitCode.DAEMON_DOWN
    );
  }
  return `http://127.0.0.1:${daemon.port}`;
}

export interface RequestOptions {
  method?: string;
  /** Parsed JSON body; serialized and sent with application/json. */
  body?: unknown;
  /** Query params appended to the path. */
  query?: Record<string, string | undefined>;
}

/** Make a request to the daemon and return the unwrapped `data`. */
export async function request(
  home: string,
  path: string,
  opts: RequestOptions = {}
): Promise<unknown> {
  const url = new URL(baseUrl(home) + path);
  for (const [k, v] of Object.entries(opts.query ?? {})) {
    if (v !== undefined) {
      url.searchParams.set(k, v);
    }
  }

  let res: Response;
  try {
    res = await fetch(url, {
      method: opts.method ?? 'GET',
      headers: opts.body !== undefined ? { 'content-type': 'application/json' } : undefined,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } catch (e) {
    throw new CliError(
      `Could not reach the daemon at ${url.origin}: ${e instanceof Error ? e.message : e}`,
      ExitCode.DAEMON_DOWN
    );
  }

  let json: unknown = undefined;
  try {
    json = await res.json();
  } catch {
    throw new CliError(`Daemon returned a non-JSON response (HTTP ${res.status})`, ExitCode.API);
  }
  return unwrapEnvelope(res.status, json);
}
