#!/usr/bin/env bun
// orchestrator CLI entry — the published bin.
//
// Layout: positional tokens form the command path; `--flags` carry options.
// Lifecycle commands manage the singleton daemon locally; all others are thin
// HTTP forwarders to it. The hidden `__serve` subcommand boots the server in
// the foreground — `start` re-execs this binary with it, detached.

import pkg from '../../package.json';
import { parseArgv } from './parse';
import { resolveAppHome } from '../boot/app-home';
import { CliError, ExitCode } from './errors';
import {
  cmdStart,
  cmdStop,
  cmdStatus,
  cmdRestart,
  cmdProjectCreate,
  cmdProjectResolve,
  cmdProjectList,
  cmdStoryPlan,
  cmdTaskNext,
  cmdTaskContext,
  cmdTaskLifecycle,
  cmdBoard,
  cmdShow,
  cmdMove,
  cmdRevert,
  cmdEdit,
  cmdCreate,
  type CommandResult,
} from './commands';

const HELP = `orchestrator ${pkg.version} — task orchestrator daemon + agent API

Lifecycle:
  orchestrator start [--port N]     start the singleton daemon (idempotent)
  orchestrator stop                 stop the running daemon
  orchestrator status               show daemon status (default command)
  orchestrator restart [--port N]   stop then start
  orchestrator version              print version

Projects:
  orchestrator project create --name N --summary S
  orchestrator project resolve --name N
  orchestrator project list

Board:
  orchestrator board <projectId>               project board (features + tasks)

Stories:
  orchestrator story plan --file story.json    (or pipe JSON via stdin)

Tasks:
  orchestrator task next --project <id>
  orchestrator task context <id>
  orchestrator task show <id>                   task + its sections
  orchestrator task start <id>
  orchestrator task complete <id>
  orchestrator task block <id> --reason "why"
  orchestrator task move <id> <status> --version N
  orchestrator task revert <id> --version N
  orchestrator task edit <id>                   structured JSON via --file/stdin
  orchestrator task create <featureId>          structured JSON via --file/stdin

Features:
  orchestrator feature show <id>                feature + its sections
  orchestrator feature move <id> <status> --version N
  orchestrator feature revert <id> --version N
  orchestrator feature edit <id>                structured JSON via --file/stdin
  orchestrator feature create <projectId>       structured JSON via --file/stdin

Interactive:
  orchestrator tui [--project <id>]    keyboard-driven board (starts the daemon)

Output is JSON on stdout (add --pretty); human status lines go to stderr.
Exit codes: 0 ok, 2 usage, 3 daemon-down, 4 API error.`;

async function dispatch(
  positionals: string[],
  flags: Record<string, string | boolean>,
  home: string
): Promise<CommandResult> {
  const [group, action] = positionals;

  switch (group) {
    case undefined:
    case 'status':
      return cmdStatus(home);
    case 'start':
      return cmdStart(home, flags);
    case 'stop':
      return cmdStop(home);
    case 'restart':
      return cmdRestart(home, flags);
    case 'version':
      return { data: { version: pkg.version }, message: pkg.version };

    case 'project':
      if (action === 'create') return cmdProjectCreate(home, flags);
      if (action === 'resolve') return cmdProjectResolve(home, flags);
      if (action === 'list') return cmdProjectList(home);
      throw new CliError(`unknown command: project ${action ?? ''}`.trim(), ExitCode.USAGE);

    case 'board':
      return cmdBoard(home, positionals);

    case 'story':
      if (action === 'plan') return cmdStoryPlan(home, flags);
      throw new CliError(`unknown command: story ${action ?? ''}`.trim(), ExitCode.USAGE);

    case 'task':
      if (action === 'next') return cmdTaskNext(home, flags);
      if (action === 'context') return cmdTaskContext(home, positionals);
      if (action === 'show') return cmdShow(home, 'task', positionals);
      if (action === 'move') return cmdMove(home, 'task', positionals, flags);
      if (action === 'revert') return cmdRevert(home, 'task', positionals, flags);
      if (action === 'edit') return cmdEdit(home, 'task', positionals, flags);
      if (action === 'create') return cmdCreate(home, 'task', positionals, flags);
      if (action === 'start' || action === 'complete' || action === 'block') {
        return cmdTaskLifecycle(home, action, positionals, flags);
      }
      throw new CliError(`unknown command: task ${action ?? ''}`.trim(), ExitCode.USAGE);

    case 'feature':
      if (action === 'show') return cmdShow(home, 'feature', positionals);
      if (action === 'move') return cmdMove(home, 'feature', positionals, flags);
      if (action === 'revert') return cmdRevert(home, 'feature', positionals, flags);
      if (action === 'edit') return cmdEdit(home, 'feature', positionals, flags);
      if (action === 'create') return cmdCreate(home, 'feature', positionals, flags);
      throw new CliError(`unknown command: feature ${action ?? ''}`.trim(), ExitCode.USAGE);

    default:
      throw new CliError(`unknown command: ${group}`, ExitCode.USAGE);
  }
}

async function main(): Promise<void> {
  const argv = Bun.argv.slice(2);

  // Hidden internal: run the server in the foreground (what `start` spawns).
  if (argv[0] === '__serve') {
    await import('../server/main');
    return;
  }

  // Interactive TUI — lazy-imported so non-TUI commands never load Ink/React.
  // The TUI (and its ink/react deps) ships ONLY in the compiled binary; the npm
  // package excludes src/tui and lists ink/react as devDependencies. So from an
  // npm install this import fails — surface a clear message instead of a raw
  // module-not-found stack.
  if (argv[0] === 'tui') {
    const { positionals: _p, flags } = parseArgv(argv.slice(1));
    let runTui: (typeof import('../tui/run'))['runTui'];
    try {
      ({ runTui } = await import('../tui/run'));
    } catch {
      console.error(
        'The interactive TUI is only available in the compiled `orchestrator` binary.\n' +
          'Build it with `bun run build:binary`, or run from a source checkout with ink/react installed.'
      );
      process.exit(ExitCode.USAGE);
    }
    await runTui({
      projectId: typeof flags.project === 'string' ? flags.project : undefined,
      port: typeof flags.port === 'string' ? Number(flags.port) : undefined,
    });
    return;
  }

  if (argv[0] === 'help' || argv.includes('--help') || argv.includes('-h')) {
    console.log(HELP);
    process.exit(ExitCode.OK);
  }

  const { positionals, flags } = parseArgv(argv);
  const home = resolveAppHome();

  try {
    const result = await dispatch(positionals, flags, home);
    if (result.message) {
      console.error(result.message);
    }
    if (result.data !== undefined) {
      console.log(JSON.stringify(result.data, null, flags.pretty ? 2 : 0));
    }
    process.exit(ExitCode.OK);
  } catch (e) {
    if (e instanceof CliError) {
      console.error(`error: ${e.message}${e.code ? ` (${e.code})` : ''}`);
      process.exit(e.exitCode);
    }
    console.error(`error: ${e instanceof Error ? e.message : String(e)}`);
    process.exit(ExitCode.GENERIC);
  }
}

void main();
