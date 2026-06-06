// Minimal argv parser for the CLI: leading/positional tokens form the command
// path (e.g. ["task", "next"]), `--flag value` / `--flag=value` / bare `--flag`
// become flags. No external dep (Bun-friendly, compile-safe).

export interface ParsedArgv {
  positionals: string[];
  flags: Record<string, string | boolean>;
}

export function parseArgv(args: string[]): ParsedArgv {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};

  for (let i = 0; i < args.length; i++) {
    const token = args[i]!;
    if (!token.startsWith('--')) {
      positionals.push(token);
      continue;
    }

    const body = token.slice(2);
    const eq = body.indexOf('=');
    if (eq !== -1) {
      flags[body.slice(0, eq)] = body.slice(eq + 1);
      continue;
    }

    const next = args[i + 1];
    if (next === undefined || next.startsWith('--')) {
      flags[body] = true;
    } else {
      flags[body] = next;
      i++;
    }
  }

  return { positionals, flags };
}
