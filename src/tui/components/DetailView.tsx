import React from 'react';
import { Box, Text } from 'ink';
import type { TaskDetail } from '../client';

const PRIORITY_COLOR: Record<string, string> = { HIGH: 'red', MEDIUM: 'yellow', LOW: 'gray' };
const STATUS_COLOR: Record<string, string> = {
  NEW: 'cyan',
  ACTIVE: 'green',
  CLOSED: 'gray',
  WILL_NOT_IMPLEMENT: 'magenta',
  TO_BE_TESTED: 'yellow',
  READY_TO_PROD: 'blue',
};

export function DetailView({ detail }: { detail: TaskDetail | null }) {
  if (!detail) {
    return <Text dimColor>Loading…</Text>;
  }

  const { task, sections } = detail;
  return (
    <Box flexDirection="column">
      <Text bold color="cyan">
        ▌ {task.title}
      </Text>
      <Text>
        <Text color={STATUS_COLOR[task.status] ?? 'white'}>[{task.status}]</Text>{' '}
        <Text color={PRIORITY_COLOR[task.priority] ?? 'white'}>{task.priority}</Text>{' '}
        <Text dimColor>complexity {task.complexity ?? '—'}</Text>
        {task.blockedBy && task.blockedBy.length > 0 ? <Text color="red"> ⛔ blocked</Text> : null}
      </Text>
      {task.summary ? (
        <Box marginTop={1}>
          <Text>{task.summary}</Text>
        </Box>
      ) : null}

      {sections.length === 0 ? (
        <Box marginTop={1}>
          <Text dimColor>(no sections)</Text>
        </Box>
      ) : (
        sections.map((s) => (
          <Box key={s.title} flexDirection="column" marginTop={1}>
            <Text bold color="yellow">
              {s.title}
            </Text>
            <Text>{s.content || <Text dimColor>(empty)</Text>}</Text>
          </Box>
        ))
      )}
    </Box>
  );
}
