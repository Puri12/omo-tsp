# omo-tsp

> A native Tern chat surface for [omo](https://omo.dev), powered by the Tern Surface Protocol.

![omo-tsp architecture](docs/architecture.svg)

`omo-tsp` keeps omo's real runtime and gives it a first-class [Tern](https://tern.so) surface. It starts
`omo --mode rpc`, folds the JSONL event stream into a transcript, and renders that transcript as native TSP
nodes through [`@stencil-hq/tern`](https://github.com/stencil-hq/tern-sdk).

## Why this exists

`omo-acp` puts omo inside Tern's generic ACP chat. `omo-tsp` takes the other route: it owns the whole screen,
so tools, thinking, diffs, todo state, dialogs, images and model controls remain visible as native Tern
primitives instead of being flattened into text.

## How it works

1. **Tern sends input** — prompts, steering text, key events, pasted images and UI answers arrive at `main.ts`.
2. **The RPC bridge talks to omo** — `rpc.ts` starts `omo --mode rpc` and sends commands over JSONL.
3. **The transcript folds events** — `transcript.ts` turns messages, tools, diffs, todos, agents and notices into stable blocks.
4. **The view renders native nodes** — `view.ts` maps blocks to omp-compatible roles, TSP cards, markdown, pickers and composer controls.
5. **Tern paints the live surface** — streaming output and settled turns appear in one coherent chat.

## What maps to what

| omo | Tern |
| --- | --- |
| your prompts and the assistant's replies | prompt bubbles (`message`) and `reply` blocks, Markdown streamed live |
| thinking | `thought` sections with their duration |
| tool calls (`bash`, `read`, `grep`, `eval`, `todo`, …) | `tool` cards with status, timer, target and output (`eval` shows its code) |
| `edit` / `write` | a word-level `diff` with a `+N −M` stat / the written file as code |
| `task` subagents | `agent` rows: running with a live timer, then done with model, tool calls, tokens, duration and the final reply |
| the todo list (`senpi.todo-state`) | a `checklist` pill above the composer, and the list inside each `todo` card |
| `setStatus` (mode, model, memory, …) and the model | the composer's status bar; the model chip opens the model picker |
| `select` / `confirm` / `input` dialogs | asked in the composer's seat: `questions` chips, Yes/No buttons, a field |
| notices, retries, compaction, extension errors | warning and error notices in the transcript |
| models and thinking levels | a model `picker` with provider logos and a thinking slider |
| omo's slash commands and skills | a `/` `picker` at the caret |
| terminal-only pickers (`/eni`, `/eni-style` from pi-eni) | a choice `picker`; the pick runs `/command <choice>` |
| pasted images | `attachment` pills in the composer and thumbnails in the prompt |
| pi-eni's status pill (`▐ AUTO ▌`) | a toned chip in the composer bar |

| omo | Tern |
| --- | --- |
| your prompts and the assistant's replies | prompt bubbles (`message`) and `reply` blocks, Markdown streamed live |
| thinking | `thought` sections with their duration |
| tool calls (`bash`, `read`, `grep`, `eval`, `todo`, …) | `tool` cards with status, timer, target and output (`eval` shows its code) |
| `edit` / `write` | a word-level `diff` with a `+N −M` stat / the written file as code |
| `task` subagents | `agent` rows: running with a live timer, then done with model, tool calls, tokens, duration and the final reply (from `senpi-task.completion`) |
| the todo list (`senpi.todo-state`) | a `checklist` pill above the composer, and the list inside each `todo` card |
| `setStatus` (mode, model, memory, …) and the model | the composer's status bar; the model chip opens the model picker |
| `select` / `confirm` / `input` dialogs | asked in the composer's seat: `questions` chips, Yes/No buttons, a field |
| notices, retries, compaction, extension errors | warning and error notices in the transcript |
| models and thinking levels | a model `picker` with provider logos and a thinking slider (Ctrl+L, `/model`, or a click on the model chip) |
| omo's slash commands and skills | a `/` `picker` at the caret while you type a command |
| commands that pick through a terminal-only picker (`/eni`, `/eni-style` from pi-eni) | a choice `picker`; the pick runs `/command <choice>` |
| pasted images (Tern's paste over OSC 5522) | `attachment` pills in the composer (× removes), sent with the prompt as images and shown as thumbnails in your message |
| pi-eni's status pill (`▐ AUTO ▌`) | a toned chip in the composer bar |

## Formatting support

Assistant replies use Tern's native Markdown renderer. This is the format support available in the
transcript and file/tool cards:

| Format | Support | Rendered as |
| --- | --- | --- |
| Plain text and paragraphs | Full | Readable assistant text with paragraph breaks |
| Headings | Full | Markdown heading hierarchy |
| Bold, italic and inline code | Full | Styled inline text and monospace code |
| Fenced code blocks | Full | Expandable syntax-highlighted code cards |
| Unordered and ordered lists | Full | Bulleted or numbered lists |
| Blockquotes | Full | Quoted text block |
| Links | Full | Clickable Markdown links |
| Markdown tables | Full | Native table with header and row alignment |
| Tool output and logs | Full | Expandable ANSI or code output inside tool cards |
| Edit diffs | Full | Word-level diff with added/removed counts |
| Written files | Full | File-path code card with expandable content |
| SVG files by relative path | Supported | Inline image preview; SVG text depends on Tern's SVG renderer |
| PNG, JPEG and WebP images | Full | Inline image with zoom action |
| Pasted images | Full | Composer attachment pill, then thumbnail in the prompt |

Markdown rendering is delegated to Tern so omo-tsp stays consistent with the rest of the Tern surface.

Every node carries omp's role vocabulary (`omp.user`, `omp.assistant`, `omp.thinking`, `omp.tool.<name>`,
`omp.run`, `omp.editor`, `omp.composer.*`, `omp.welcome`, `omp.turn.usage`), so Tern's built-in omp
stylesheets draw omo with omp's look: the composer card with its model chip, context meter and send button,
run boxes for `bash`/`eval`, and the per-turn time and token footer.

## Quick start

```sh
bun install
bun src/main.ts [omo args…]      # e.g. --continue, --session <file>, --model <id>
```

Every argument goes to `omo --mode rpc`; a resumed session's history is drawn on start. Outside Tern (no TSP
handshake), `omo-tsp` falls back to running omo with the same arguments.

For the local Tern shortcut, the shell function routes session options such as `omo --continue` to this
client. A plain message, `omo update`, `-p` and `--resume` remain with the original omo CLI.

| Key | Does |
| --- | --- |
| Enter | Send; while omo works, steer the running turn |
| Shift+Enter, Alt+Enter | New line |
| Esc | Interrupt the running turn |
| ↑ (empty draft) | Recall the last prompt |
| `/` | Command picker: ↑↓ to move, Tab or Enter to complete, Esc to dismiss |
| Ctrl+L | Model picker: type to search, Alt+←/→ for thinking, Enter to switch |
| Ctrl+C | Interrupt, else clear the draft, else quit |
| Ctrl+D (empty draft), `/exit` | Quit |

omo-tsp announces Tern's `edit`, `undo` and `send` features, so the composer takes Tern's native selection
editing, ⌘Z undo and prompts sent from elsewhere in Tern.

`OMO_TSP_COMMAND` picks the omo executable (default `omo`). `TERN_TSP_RECORD=<file>` records every TSP
message as JSONL.

## Develop and test

```sh
bun test
bun run typecheck
```

`test/fixtures/fake-omo.ts` speaks omo's rpc and plays fixed scenarios, so every view can be brought up in
Tern without spending tokens:

```sh
OMO_TSP_COMMAND=test/fixtures/fake-omo.ts bun src/main.ts
```

Then send `tools`, `agents`, `ask`, `errors` or `stream`.

### Project map

| File | Responsibility |
| --- | --- |
| `src/main.ts` | Tern connection, omo lifecycle, input and UI response routing |
| `src/rpc.ts` | omo child process and JSONL RPC commands |
| `src/transcript.ts` | event folding, session restore and block state |
| `src/view.ts` | transcript/composer blocks mapped to TSP nodes |
| `src/diff.ts` | edit and write summaries |
| `src/picker.ts` | command, model, thinking and choice pickers |
| `src/paste.ts` | pasted image data and attachment handling |
| `test/` | deterministic transcript, view, picker, diff and paste coverage |

## License

MIT
