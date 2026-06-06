import React from 'react';
import { Box, Text } from 'ink';
import type { Row } from '../view-model';

const PRIORITY_COLOR: Record<string, string> = { HIGH: 'red', MEDIUM: 'yellow', LOW: 'gray' };
const STATUS_COLOR: Record<string, string> = {
  NEW: 'cyan',
  ACTIVE: 'green',
  CLOSED: 'gray',
  WILL_NOT_IMPLEMENT: 'magenta',
  TO_BE_TESTED: 'yellow',
  READY_TO_PROD: 'blue',
};

export interface BoardViewProps {
  projectName: string;
  rows: Row[];
  selectedIndex: number;
  message?: string;
}

export function BoardView({ projectName, rows, selectedIndex, message }: BoardViewProps) {
  return (
    <Box flexDirection="column">
      <Text bold color="cyan">
        ▌ {projectName}
      </Text>
      {rows.length === 0 ? (
        <Text dimColor> (no features — press n to add a story)</Text>
      ) : (
        rows.map((row, i) => <RowLine key={`${row.kind}:${row.id}`} row={row} selected={i === selectedIndex} />)
      )}
      {message ? <Text dimColor>{message}</Text> : null}
    </Box>
  );
}

function RowLine({ row, selected }: { row: Row; selected: boolean }) {
  const pointer = selected ? '❯ ' : '  ';

  if (row.kind === 'feature') {
    return (
      <Text inverse={selected}>
        {pointer}
        {row.expanded ? '▾' : '▸'} <Text bold>{row.name}</Text>{'  '}
        <Text color={STATUS_COLOR[row.status] ?? 'white'}>[{row.status}]</Text>{' '}
        <Text color={PRIORITY_COLOR[row.priority] ?? 'white'}>{row.priority}</Text>{' '}
        <Text dimColor>
          {row.doneCount}/{row.taskCount}
        </Text>
      </Text>
    );
  }

  return (
    <Text inverse={selected}>
      {pointer}
      {'   '}
      <Text color={STATUS_COLOR[row.status] ?? 'white'}>[{row.status}]</Text> {row.title}{' '}
      <Text color={PRIORITY_COLOR[row.priority] ?? 'white'}>{row.priority}</Text>
      {row.blocked ? <Text color="red"> ⛔</Text> : null}
    </Text>
  );
}
