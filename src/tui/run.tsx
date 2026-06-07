import React from 'react';
import { render } from 'ink';
import { resolveAppHome } from '../boot/app-home';
import { startDaemon } from '../cli/daemon';
import { DEFAULT_PORT } from '../defaults';
import { httpTuiClient } from './client';
import { App } from './App';

// `orchestrator tui` entry. Interactive, so it ensures the daemon is up (starts
// it if needed) and then renders against the one global instance.

export async function runTui(opts: { projectId?: string; port?: number } = {}): Promise<void> {
  const home = resolveAppHome();
  const port = opts.port ?? (Number(process.env.PORT) || DEFAULT_PORT);

  await startDaemon(home, port);
  const client = httpTuiClient(home);

  const projects = await client.listProjects();
  let projectId = opts.projectId;
  let projectName: string | undefined;

  if (projectId) {
    projectName = projects.find((p) => p.id === projectId)?.name ?? projectId;
  } else if (projects.length === 0) {
    console.error(
      'No projects yet. Create one:\n  orchestrator project create --name <name> --summary <summary>'
    );
    process.exit(1);
  } else if (projects.length === 1) {
    projectId = projects[0]!.id;
    projectName = projects[0]!.name;
  }
  // else: >1 projects and none chosen — leave projectId undefined so the TUI
  // opens on the project picker instead of silently defaulting to the first.

  const { waitUntilExit } = render(
    <App client={client} projectId={projectId} projectName={projectName} />
  );
  await waitUntilExit();
}
