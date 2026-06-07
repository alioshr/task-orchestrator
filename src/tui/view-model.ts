// Pure view-model for the TUI board: flatten the /ui board (features each with
// tasks) into a navigable flat row list given a set of expanded feature ids,
// and a substring filter. Kept free of Ink/React so it is unit-testable.

export interface BoardTask {
  id: string;
  title: string;
  status: string;
  priority: string;
  version: number;
  complexity?: number;
  summary?: string;
  description?: string | null;
  blockedBy?: string[];
}

export interface BoardFeature {
  id: string;
  name: string;
  status: string;
  priority: string;
  version: number;
  tasks: BoardTask[];
}

export interface BoardLike {
  project: { id: string; name: string };
  features: BoardFeature[];
}

export type Row =
  | {
      kind: 'feature';
      id: string;
      name: string;
      status: string;
      priority: string;
      version: number;
      expanded: boolean;
      taskCount: number;
      doneCount: number;
      depth: 0;
    }
  | {
      kind: 'task';
      id: string;
      title: string;
      status: string;
      priority: string;
      blocked: boolean;
      version: number;
      featureId: string;
      depth: 1;
    };

export function buildRows(board: BoardLike, expanded: Set<string>): Row[] {
  const rows: Row[] = [];

  for (const feature of board.features) {
    const isExpanded = expanded.has(feature.id);
    rows.push({
      kind: 'feature',
      id: feature.id,
      name: feature.name,
      status: feature.status,
      priority: feature.priority,
      version: feature.version,
      expanded: isExpanded,
      taskCount: feature.tasks.length,
      doneCount: feature.tasks.filter((t) => t.status === 'CLOSED').length,
      depth: 0,
    });

    if (isExpanded) {
      for (const task of feature.tasks) {
        rows.push({
          kind: 'task',
          id: task.id,
          title: task.title,
          status: task.status,
          priority: task.priority,
          blocked: (task.blockedBy?.length ?? 0) > 0,
          version: task.version,
          featureId: feature.id,
          depth: 1,
        });
      }
    }
  }

  return rows;
}

/**
 * Substring filter (case-insensitive). A feature is kept if its name matches
 * (with all its tasks) or if any of its tasks match (keeping only those tasks).
 * An empty/whitespace query returns the board unchanged.
 */
export function filterBoard(board: BoardLike, query: string): BoardLike {
  const q = query.trim().toLowerCase();
  if (!q) {
    return board;
  }

  const features: BoardFeature[] = [];
  for (const feature of board.features) {
    if (feature.name.toLowerCase().includes(q)) {
      features.push(feature);
      continue;
    }
    const matchingTasks = feature.tasks.filter((t) => t.title.toLowerCase().includes(q));
    if (matchingTasks.length > 0) {
      features.push({ ...feature, tasks: matchingTasks });
    }
  }

  return { project: board.project, features };
}
