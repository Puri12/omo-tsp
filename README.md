# omo-tsp

Runs [omo](https://omo.dev) as a native chat in [Tern](https://tern.so), the way Tern draws omp: over the
Tern Surface Protocol (TSP) instead of a cell-painted TUI.

`omo-tsp` starts `omo --mode rpc`, folds its event stream into a transcript, and sends that transcript to
Tern as TSP nodes through [`@stencil-hq/tern`](https://github.com/stencil-hq/tern-sdk):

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

Every node carries omp's role vocabulary (`omp.user`, `omp.assistant`, `omp.thinking`, `omp.tool.<name>`,
`omp.run`, `omp.editor`, `omp.composer.*`, `omp.welcome`, `omp.turn.usage`), so Tern's built-in omp
stylesheets draw omo with omp's look: the composer card with its model chip, context meter and send button,
run boxes for `bash`/`eval`, and the per-turn time and token footer.

It is separate from [omo-acp](../omo-acp), which puts omo in Tern's generic ACP chat. omo-tsp owns its
whole screen, so nothing is lost in an ACP translation.

## Use

```sh
bun install
bun src/main.ts [omo args…]      # e.g. --continue, --session <file>, --model <id>
```

Every argument goes to `omo --mode rpc`; a resumed session's history is drawn on start. Outside Tern
(no TSP handshake) `omo-tsp` just runs `omo` with the same arguments.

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

## Develop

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
