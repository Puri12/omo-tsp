# omo-tsp

한국어 문서: [README.ko.md](README.ko.md)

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

## Support status

This table is the current implementation boundary. `Partial` means the main path works but some data is
lost or simplified, especially when a session is reopened with `--continue`.

| Area | Status | Current behavior | Remaining gap |
| --- | --- | --- | --- |
| Prompts, replies and streaming Markdown | Supported | Live text, paragraphs, lists, tables, links and code render natively | None known |
| Thinking blocks | Supported | Live `Thinking…` section, then collapsible `Thought for Ns` | Restored thoughts have no original duration |
| Tool cards | Supported | Status, timer, target, output and tool-specific cards | Unknown tools use a generic card |
| Tool history after `--continue` | Partial | Tool name, arguments and done state are restored | Output, details, diff and timing are not fully restored |
| `read` output | Partial | File path appears in the Read card | Read content is not rendered as a dedicated body |
| Edit and write diffs | Supported | Word-level diff, path and `+N −M` summary | Historical diffs are lost on session restore |
| Todo state | Supported | HUD checklist and expanded todo cards | None known |
| Background subagents | Supported | Running row, model, tools, tokens, duration and result | Historical stats may be incomplete after restore |
| Questions and dialogs | Supported | Select, confirm, input and editor dialogs in the composer | Advanced multi-field editor flows are simplified |
| Models and thinking levels | Supported | Model picker and thinking slider | Fallback chain details are not shown |
| Retry and fallback | Partial | Retry warning and model changes are visible | Retry completion, reason and fallback chain are not explicit |
| Compaction | Partial | Context compaction start notice is shown | Completion, summary and before/after context are not shown |
| Status bar (`setStatus`) | Supported | Status chips, including pi-eni's mode pill | Widget-specific layout is not preserved |
| Extension widgets (`setWidget`) | Planned | Request is safely ignored | Widget content and lifecycle are not rendered |
| Editor updates (`set_editor_text`) | Planned | Request is safely ignored | omo-driven composer text updates are not applied |
| Subagent cost updates | Planned | Request is safely ignored | Cost updates are not reflected in agent rows |
| Images and pasted attachments | Supported | Attachment pills, thumbnails and zoomable images | SVG text depends on Tern's SVG renderer |
| Custom extension messages | Partial | omo wake/completion messages are handled | Other custom message types are not shown |

## Roadmap

The roadmap is ordered by user-visible impact rather than implementation size.

### Phase 1 — Restore complete session history

- [x] Restore tool output and `details` from `get_messages`
- [x] Restore edit diffs and written-file previews after `--continue`
- [x] Restore tool timing and historical subagent statistics
- [x] Add regression fixtures for a resumed transcript with completed tools

Phase 1 was verified with a real omo session: after writing and editing `restore.txt`, starting a background
task, quitting, and reopening with `omo --continue`, the resumed Tern surface restored the edit diff, todo
state, subagent row, and the final `alpha / BETA / gamma` content.

### Phase 2 — Complete the live omo surface

- [x] Render `setWidget` requests as native composer or transcript nodes
- [x] Apply `set_editor_text` to the active composer or dialog editor
- [x] Reflect `setSubagentCost` in the composer usage footer
- [x] Render Read output in a dedicated expandable code body

Phase 2 was verified with 25 regression tests, typecheck, and a real omo Tern run. The real run read a
three-line file and showed all three lines inside the expandable Read card with zero TSP errors. Widget,
editor-text and subagent-cost payloads were verified through the RPC contract and native view tests.

### Phase 3 — Make runtime transitions explicit

- [x] Add compaction completion, failure and context before/after notices
- [x] Show retry completion and fallback reason
- [x] Show the selected fallback model and fallback chain when available
- [ ] Preserve more extension UI request metadata without auto-dropping unknown content

Phase 3 now renders compaction success, cancellation and failure notices, retry completion, fallback
application and fallback exhaustion. The transcript branches are covered by regression tests. In real omo
QA, a direct `compact` RPC on a small session returned `Nothing to compact`, so no compaction event was
available to render; sending `/compact` through the generic TSP prompt path was correctly rejected by omo
as an interactive command. The remaining extension metadata item is intentionally carried into a later phase.

### Phase 4 — Broaden compatibility coverage

- [x] Add fixtures for every supported RPC event and extension UI method
- [x] Add a fixture QA scenario for compaction and retry/fallback
- [x] Add restore snapshots for dialogs, widgets and custom messages
- [x] Keep the support-status table synchronized with the fixture matrix

Phase 4 fixture matrix (verified in a real Tern tab with the fake omo runtime):

| Fixture scenario | Coverage |
| --- | --- |
| `tools` | todo, read, grep, edit, write, eval, bash, web search |
| `agents` | background task start, wake and completion statistics |
| `ask` | select, confirm and input dialogs |
| `errors` | notify, extension error, retry start and failed tool |
| `stream` | thinking, Markdown table, fenced code and lists |
| `lifecycle` | widget, editor text, subagent cost, compaction, retry, fallback and custom wake |

Run any scenario with `OMO_TSP_COMMAND=test/fixtures/fake-omo.ts bun src/main.ts` and send its name in the
composer. The fixture matrix covers the support-status table's native transcript and composer paths without
spending model tokens.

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

For compatibility coverage, the fixture also accepts `lifecycle`. It replays widget/editor/cost requests,
compaction, retry, fallback and custom wake events without contacting a model:

```sh
OMO_TSP_COMMAND=test/fixtures/fake-omo.ts bun src/main.ts
# send: lifecycle
```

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
| `test/fixtures/fake-omo.ts` | `tools`, `agents`, `ask`, `errors`, `stream` and `lifecycle` event scenarios |

## License

MIT
