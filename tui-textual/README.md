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

Master-detail board: move the cursor and the right pane re-renders the
highlighted card's sections live. `e` edit (in-app form) · `n` new feature ·
`+` new task · `a`/`N` quick-move · `x`/`w` close/abandon (these confirm first) ·
`b` revert · `t` toggle Tree/Table view · `s` sort the table · `q` quit. In the
edit form: scalar fields up top (focused field grows tall), each **section body
in its own tab** · `ctrl+r` toggles a Markdown preview of the active section ·
`ctrl+s` save · `esc` cancel.

**Command palette (`ctrl+p`):** fuzzy-jump to any feature or task by name, and run
board actions (new/edit/move/revert/refresh) without leaving the keyboard.

## Status

Beyond Ink parity. A live **master-detail** layout (left Tree, right pane that
follows the cursor) replaces screen-stacking, and edit/create happen in an
**in-app modal form** (Input/Select/TextArea per section) — no $EDITOR suspend.
Every CLI call runs **off the event loop** in a worker, so the UI never blocks:
cursor-move detail fetches are exclusive (latest wins), mutations show a spinner
and raise a success/error **toast**. A `ctrl+p` **command palette** fuzzy-jumps to
any card and runs board actions; `t` toggles a sortable **DataTable** view of
tasks (both drive the same detail pane and mutation keys). Picker → board
(Kanagawa Lotus theme, status/priority badges) · sections render as Markdown in
place · quick-move + revert.
