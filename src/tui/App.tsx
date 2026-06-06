import React, { useCallback, useEffect, useState } from 'react';
import { Box, Text, useApp, useInput } from 'ink';
import { BoardView } from './components/BoardView';
import { buildRows, type BoardLike } from './view-model';
import type { TuiClient } from './client';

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
}

export function App({ client, projectId, projectName }: AppProps) {
  const { exit } = useApp();
  const { board, error, refresh } = useBoard(client, projectId);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [message, setMessage] = useState('');

  const rows = board ? buildRows(board, expanded) : [];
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
    if (input === 'q' || (key.ctrl && input === 'c')) {
      exit();
      return;
    }
    if (input === 'r') {
      void refresh().then(() => setMessage('Refreshed.'));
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

    if (input === 'l' || key.return || key.rightArrow) {
      if (selected.kind === 'feature') toggleExpand(selected.id);
      return;
    }
    if (input === 'h' || key.leftArrow) {
      if (selected.kind === 'feature') collapse(selected.id);
      else collapse(selected.featureId);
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

  return (
    <Box flexDirection="column">
      <BoardView projectName={projectName} rows={rows} selectedIndex={safeIndex} />
      <Box marginTop={1}>
        <Text dimColor>
          j/k move · l/h expand · a active · x close · w wni · N new · r refresh · q quit
        </Text>
      </Box>
      {error ? <Text color="red">! {error}</Text> : null}
      {message ? <Text color="green">{message}</Text> : null}
    </Box>
  );
}
