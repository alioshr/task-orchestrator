import React, { useCallback, useEffect, useState } from 'react';
import { Box, Text, useApp, useInput, useStdin } from 'ink';
import { BoardView } from './components/BoardView';
import { DetailView } from './components/DetailView';
import { ProjectPicker } from './components/ProjectPicker';
import { buildRows, filterBoard, type BoardLike } from './view-model';
import {
  cardToYaml,
  parseCardYaml,
  parseEditCard,
  featureCardToYaml,
  parseFeatureEditCard,
  blankFeatureYaml,
  blankTaskYaml,
  parseNewFeatureYaml,
} from './card-yaml';
import { editInEditor } from './editor';
import type { FeatureDetail, ProjectRef, TaskDetail, TuiClient } from './client';

// Container: owns UI state (selection, expanded set, status line) and wires
// keystrokes to the /ui client. Server state (the board) lives in the useBoard
// hook rather than raw effects sprinkled through the component.

function useBoard(client: TuiClient, projectId: string | null) {
  const [board, setBoard] = useState<BoardLike | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!projectId) {
      setBoard(null);
      return;
    }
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
  // Initial selection. Omit (e.g. ambiguous startup) to open on the picker.
  projectId?: string;
  projectName?: string;
  // Injectable so the $EDITOR flows are testable without spawning an editor.
  editText?: (initial: string) => string;
}

export function App({ client, projectId, projectName, editText = editInEditor }: AppProps) {
  const { exit } = useApp();
  const { isRawModeSupported, setRawMode } = useStdin();
  const [current, setCurrent] = useState<ProjectRef | null>(
    projectId ? { id: projectId, name: projectName ?? projectId } : null
  );
  const { board, error, refresh } = useBoard(client, current?.id ?? null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [message, setMessage] = useState('');
  const [mode, setMode] = useState<'board' | 'filter' | 'detail' | 'picker'>(
    current ? 'board' : 'picker'
  );
  const [filterQuery, setFilterQuery] = useState('');
  const [detail, setDetail] = useState<TaskDetail | null>(null);
  const [projects, setProjects] = useState<ProjectRef[]>([]);
  const [pickerIndex, setPickerIndex] = useState(0);

  const loadProjects = useCallback(async () => {
    try {
      setProjects(await client.listProjects());
    } catch (e) {
      setMessage(`✗ ${e instanceof Error ? e.message : String(e)}`);
    }
  }, [client]);

  const openPicker = useCallback(async () => {
    setPickerIndex(0);
    setMode('picker');
    await loadProjects();
  }, [loadProjects]);

  // Ambiguous startup (no project chosen): load the list for the opening picker.
  useEffect(() => {
    if (!current) void loadProjects();
    // Mount only: subsequent picker opens go through openPicker.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
    // Fetch the detail (not the board row) so the card carries section bodies,
    // which only the detail endpoint returns.
    let detail: TaskDetail;
    try {
      detail = await client.fetchTaskDetail(taskId);
    } catch (e) {
      setMessage(`✗ ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    const t = detail.task;

    const yaml = cardToYaml(
      {
        id: t.id,
        status: t.status,
        title: t.title,
        summary: t.summary ?? '',
        description: t.description ?? '',
        priority: t.priority,
        complexity: t.complexity ?? 1,
      },
      [...detail.sections]
        .sort((a, b) => a.ordinal - b.ordinal)
        .map((s) => ({ title: s.title, content: s.content }))
    );

    const edited = runEditor(yaml);
    if (edited === null) return;

    let fields, sections;
    try {
      ({ fields, sections } = parseEditCard(edited));
    } catch (e) {
      setMessage(`✗ invalid YAML: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    if (Object.keys(fields).length === 0 && Object.keys(sections).length === 0) {
      setMessage('No changes.');
      return;
    }

    try {
      await client.editTask(t.id, fields as Record<string, unknown>, t.version, sections);
      await refresh();
      setMessage(`Edited "${t.title}".`);
    } catch (e) {
      setMessage(`✗ ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const editFeatureCard = async (featureId: string) => {
    // Like editTaskCard, but features carry `name` (not title) and have no
    // complexity; section bodies only come from the feature detail endpoint.
    let detail: FeatureDetail;
    try {
      detail = await client.fetchFeatureDetail(featureId);
    } catch (e) {
      setMessage(`✗ ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    const f = detail.feature;

    const yaml = featureCardToYaml(
      {
        id: f.id,
        status: f.status,
        name: f.name,
        summary: f.summary ?? '',
        description: f.description ?? '',
        priority: f.priority,
      },
      [...detail.sections]
        .sort((a, b) => a.ordinal - b.ordinal)
        .map((s) => ({ title: s.title, content: s.content }))
    );

    const edited = runEditor(yaml);
    if (edited === null) return;

    let fields, sections;
    try {
      ({ fields, sections } = parseFeatureEditCard(edited));
    } catch (e) {
      setMessage(`✗ invalid YAML: ${e instanceof Error ? e.message : String(e)}`);
      return;
    }
    if (Object.keys(fields).length === 0 && Object.keys(sections).length === 0) {
      setMessage('No changes.');
      return;
    }

    try {
      await client.editFeature(f.id, fields as Record<string, unknown>, f.version, sections);
      await refresh();
      setMessage(`Edited "${f.name}".`);
    } catch (e) {
      setMessage(`✗ ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const createFeatureFlow = async () => {
    if (!current) return;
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
      const created = await client.createFeature(current.id, fields as Record<string, unknown>);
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
    // Project picker: choose which project's board to show.
    if (mode === 'picker') {
      if (key.escape || input === 'q') {
        if (current) setMode('board');
        else exit(); // no project to fall back to
        return;
      }
      if (projects.length === 0) return;
      if (input === 'j' || key.downArrow) {
        setPickerIndex((i) => Math.min(i + 1, projects.length - 1));
        return;
      }
      if (input === 'k' || key.upArrow) {
        setPickerIndex((i) => Math.max(i - 1, 0));
        return;
      }
      if (key.return || input === 'l' || key.rightArrow) {
        const chosen = projects[pickerIndex];
        if (chosen) {
          setCurrent(chosen);
          setExpanded(new Set());
          setSelectedIndex(0);
          setMode('board');
          setMessage(`Switched to "${chosen.name}".`);
        }
        return;
      }
      return;
    }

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
    if (input === 'p') {
      void openPicker();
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
      if (selected.kind === 'feature') void editFeatureCard(selected.id);
      else void editTaskCard(selected.id);
      return;
    }

    if (input === 'b') {
      const label = selected.kind === 'task' ? selected.title : selected.name;
      void client
        .revert(selected.kind, selected.id, selected.version)
        .then(() => refresh())
        .then(() => setMessage(`Reverted "${label}" one step`))
        .catch((e) => setMessage(`✗ ${e instanceof Error ? e.message : String(e)}`));
      return;
    }

    const target = QUICK_MOVE[input];
    if (target) {
      const label = selected.kind === 'task' ? selected.title : selected.name;
      void client
        .move(selected.kind, selected.id, target, selected.version)
        .then((outcome) => {
          const stranded = outcome?.affectedDependents?.length ?? 0;
          const warn = stranded > 0 ? ` · ${stranded} dependent(s) still blocked — reassess` : '';
          setMessage(`Moved "${label}" → ${target}${warn}`);
          return refresh();
        })
        .catch((e) => setMessage(`✗ ${e instanceof Error ? e.message : String(e)}`));
    }
  });

  const footer =
    mode === 'picker'
      ? 'j/k move · enter/l select · esc/q back'
      : mode === 'detail'
        ? 'e edit · h/esc/q back'
        : 'j/k move · l open/expand · h collapse · n new feature · + new task · e edit · / filter · p project · a/x/w/N move · b revert · r refresh · q quit';

  return (
    <Box flexDirection="column">
      {mode === 'picker' ? (
        <ProjectPicker projects={projects} selectedIndex={pickerIndex} />
      ) : mode === 'detail' ? (
        <DetailView detail={detail} />
      ) : (
        <>
          <BoardView projectName={current?.name ?? ''} rows={rows} selectedIndex={safeIndex} />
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
