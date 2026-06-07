# orchestrator-tui (Textual)

An experimental [Textual](https://textual.textualize.io/) frontend for
task-orchestrator, built **alongside** the Ink TUI so the two can be compared.

## Architecture

Pure presentation. It shells out to the `orchestrator` CLI — the blessed,
language-agnostic contract (JSON on stdout, messages on stderr, exit codes) —
and never touches the daemon or SQLite directly:

```
orchestrator-tui (Python / Textual)
   └─ subprocess: `orchestrator board <id>` → parse stdout JSON
        └─ orchestrator CLI (TS binary)
             └─ HTTP /ui/* → daemon → SQLite
```

`client.py` is the seam; its subprocess runner is injectable, so the whole app
is driven in tests with canned JSON and never spawns a process.

## Run

Needs a running daemon (`orchestrator start`) with at least one project.

```sh
uv run orchestrator-tui                 # opens the project picker
uv run orchestrator-tui --project <id>  # opens straight onto a board
```

Compare against the Ink TUI: `orchestrator tui`.

## Test

```sh
uv run pytest
```

## Keys

On the board: `enter` open detail · `e` edit card ($EDITOR) · `a`/`x`/`w`/`N`
quick-move · `b` revert · `q` quit. In detail: `esc`/`q`/`h` back.

## Status

Picker → board (Kanagawa Lotus theme, status/priority badges) · detail view
(sections as Markdown) · quick-move + revert · edit card via $EDITOR. Granular
create (one feature/task) is the remaining gap vs the Ink TUI.
