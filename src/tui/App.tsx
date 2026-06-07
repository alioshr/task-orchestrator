import React, { useCallback, useEffect, useState } from 'react';
import { Box, Text, useApp, useInput, useStdin } from 'ink';
import { BoardView } from './components/BoardView';
import { DetailView } from './components/DetailView';
import { buildRows, filterBoard, type BoardLike, type BoardTask } from './view-model';
import {
  cardToYaml,
  parseCardYaml,
  blankFeatureYaml,
  blankTaskYaml,
  parseNewFeatureYaml,
} from './card-yaml';
import { editInEditor } from './editor';
import type { TaskDetail, TuiClient } from './client';

function findTask(board: BoardLike, id: string): BoardTask | undefined {
  for (const feature of board.features) {
    const task = feature.tasks.find((t) => t.id === id);
    if (task) return task;
  }
  return undefined;
}

// Container: owns UI state (selection, expanded set, status line) and wires
// keystrokes to the /ui client. Server state (the board) lives in the useBoard
// hook rather than raw effects sprinkled through the component.

function useBoard(client: TuiClient, projectId: string) {
  const [board, setBoard] = useState<BoardLike | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      setBoard(await client.fetchBoard(projectId));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [client, projectId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  return { board, error, refresh };
}

const QUICK_MOVE: Record<string, string> = {
  a: 'ACTIVE',
  x: 'CLOSED',
  w: 'WILL_NOT_IMPLEMENT',
  N: 'NEW',
};

export interface AppProps {
  client: TuiClient;
  projectId: string;
  projectName: string;
  // Injectable so the $EDITOR flows are testable without spawning an editor.
  editText?: (initial: string) => string;
}

export function App({ client, projectId, projectName, editText = editInEditor }: AppProps) {
  const { exit } = useApp();
  const { isRawModeSupported, setRawMode } = useStdin();
  const { board, error, refresh } = useBoard(client, projectId);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [message, setMessage] = useState('');
  const [mode, setMode] = useState<'board' | 'filter' | 'detail'>('board');
  const [filterQuery, setFilterQuery] = useState('');
  const [detail, setDetail] = useState<TaskDetail | null>(null);

  const openDetail = async (taskId: string) => {
    setMode('detail');
    setDetail(null);
    try {
      setDetail(await client.fetchTaskDetail(taskId));
    } catch (e) {
      setMode('board');
      setMessage(`✗ ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  // Run the injected editor with the Ink raw-mode dance around it. Returns the
  // edited text, or null if the editor failed (message already set).
  const runEditor = (initial: string): string | null => {
    try {
      if (isRawModeSupported) setRawMode(false);
      return editText(initial);
    } catch (e) {
      setMessage(`✗ editor: ${e instanceof Error ? e.message : String(e)}`);
      return null;
    } finally {
      if (isRawModeSupported) setRawMode(true);
    }
  };

  const editTaskCard = async (taskId: string) => {
    if (!board) return;
    const full = findTask(board, taskId);
    if (!full) return;

    const yaml = cardToYaml({
      id: full.id,
      status: full.status,
      title: full.title,
      summary: full.summary ?? '',
      description: full.description ?? '',
      priority: full.priority,
      complexity: full.complexity ?? 1,
    });

    const edited = runEditor(yaml);
    if (edited === null) return;

    let fields;
    try {
      fields = parseCardYaml(edited);
    } catch (e) {
      setMessage(`✗ invalid YAML: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    if (Object.keys(fields).length === 0) {
      setMessage('No changes.');
      return;
    }

    try {
      await client.editTask(full.id, fields as Record<string, unknown>, full.version);
      await refresh();
      setMessage(`Edited "${full.title}".`);
    } catch (e) {
      setMessage(`✗ ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const createFeatureFlow = async () => {
    const edited = runEditor(blankFeatureYaml());
    if (edited === null) return;

    let fields;
    try {
      fields = parseNewFeatureYaml(edited);
    } catch (e) {
      setMessage(`✗ invalid YAML: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    if (!fields.name?.trim()) {
      setMessage('Cancelled (no name).');
      return;
    }

    try {
      const created = await client.createFeature(projectId, fields as Record<string, unknown>);
      await refresh();
      setExpanded((prev) => new Set(prev).add(created.id));
      setMessage(`Created feature "${fields.name}".`);
    } catch (e) {
      setMessage(`✗ ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const createTaskFlow = async (featureId: string) => {
    const edited = runEditor(blankTaskYaml());
    if (edited === null) return;

    let fields;
    try {
      fields = parseCardYaml(edited);
    } catch (e) {
      setMessage(`✗ invalid YAML: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    if (!fields.title?.trim()) {
      setMessage('Cancelled (no title).');
      return;
    }

    try {
      await client.createTask(featureId, fields as Record<string, unknown>);
      await refresh();
      setExpanded((prev) => new Set(prev).add(featureId));
      setMessage(`Created task "${fields.title}".`);
    } catch (e) {
      setMessage(`✗ ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const rows = board ? buildRows(filterBoard(board, filterQuery), expanded) : [];
  const safeIndex = rows.length === 0 ? 0 : Math.min(selectedIndex, rows.length - 1);
  const selected = rows[safeIndex];

  const toggleExpand = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });

  const collapse = (id: string) =>
    setExpanded((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });

  useInput((input, key) => {
    // Filter input mode captures text; everything else is a navigation key.
    if (mode === 'filter') {
      if (key.return) {
        setMode('board');
      } else if (key.escape) {
        setMode('board');
        setFilterQuery('');
      } else if (key.backspace || key.delete) {
        setFilterQuery((q) => q.slice(0, -1));
      } else if (input && !key.ctrl && !key.meta) {
        setFilterQuery((q) => q + input);
      }
      return;
    }

    // Detail view: a focused read of one card's sections.
    if (mode === 'detail') {
      if (input === 'q' || input === 'h' || key.escape || key.leftArrow) {
        setMode('board');
        return;
      }
      if (input === 'e' && detail) {
        const taskId = detail.task.id;
        void editTaskCard(taskId).then(() => openDetail(taskId));
        return;
      }
      return;
    }

    if (input === 'q' || (key.ctrl && input === 'c')) {
      exit();
      return;
    }
    if (input === '/') {
      setMode('filter');
      return;
    }
    if (input === 'r') {
      void refresh().then(() => setMessage('Refreshed.'));
      return;
    }
    // Create a feature — works even on an empty board (no rows yet).
    if (input === 'n') {
      void createFeatureFlow();
      return;
    }
    if (rows.length === 0) return;

    if (input === 'j' || key.downArrow) {
      setSelectedIndex(Math.min(safeIndex + 1, rows.length - 1));
      return;
    }
    if (input === 'k' || key.upArrow) {
      setSelectedIndex(Math.max(safeIndex - 1, 0));
      return;
    }
    if (!selected) return;

    // Add a task under the selected feature (or the feature owning the
    // selected task).
    if (input === '+') {
      const featureId = selected.kind === 'feature' ? selected.id : selected.featureId;
      void createTaskFlow(featureId);
      return;
    }

    if (input === 'l' || key.return || key.rightArrow) {
      if (selected.kind === 'feature') toggleExpand(selected.id);
      else void openDetail(selected.id);
      return;
    }
    if (input === 'o') {
      if (selected.kind === 'task') void openDetail(selected.id);
      return;
    }
    if (input === 'h' || key.leftArrow) {
      if (selected.kind === 'feature') collapse(selected.id);
      else collapse(selected.featureId);
      return;
    }

    if (input === 'e') {
      if (selected.kind !== 'task') {
        setMessage('Edit (e) applies to a task.');
        return;
      }
      void editTaskCard(selected.id);
      return;
    }

    const target = QUICK_MOVE[input];
    if (target) {
      if (selected.kind !== 'task') {
        setMessage('Move applies to a task (features roll up from their tasks).');
        return;
      }
      void client
        .move('task', selected.id, target, selected.version)
        .then(() => refresh())
        .then(() => setMessage(`Moved "${selected.title}" → ${target}`))
        .catch((e) => setMessage(`✗ ${e instanceof Error ? e.message : String(e)}`));
    }
  });

  const footer =
    mode === 'detail'
      ? 'e edit · h/esc/q back'
      : 'j/k move · l open/expand · h collapse · n new feature · + new task · e edit · / filter · a/x/w/N move · r refresh · q quit';

  return (
    <Box flexDirection="column">
      {mode === 'detail' ? (
        <DetailView detail={detail} />
      ) : (
        <>
          <BoardView projectName={projectName} rows={rows} selectedIndex={safeIndex} />
          {mode === 'filter' || filterQuery ? (
            <Text color={mode === 'filter' ? 'yellow' : 'gray'}>
              /{filterQuery}
              {mode === 'filter' ? '█' : '  (esc clears)'}
            </Text>
          ) : null}
        </>
      )}
      <Box marginTop={1}>
        <Text dimColor>{footer}</Text>
      </Box>
      {error ? <Text color="red">! {error}</Text> : null}
      {message ? <Text color="green">{message}</Text> : null}
    </Box>
  );
}
