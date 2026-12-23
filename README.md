# omo-tsp

한국어 문서: [README.ko.md](README.ko.md)

Roadmap: [ROADMAP.md](ROADMAP.md)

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
| `edit` / `write` | a word-level `diff` with a `+N −M` stat / the written file as code, an SVG drawn above it |
| `task` subagents | `agent` rows, one per child of a `tasks: [...]` batch: running with a live timer and, for foreground tasks, what the child is doing (`turn 2 (3 tools)`), then done with model, tool calls, tokens, duration and the final reply |
| the todo list (`senpi.todo-state`) | a `checklist` pill above the composer, and the list inside each `todo` card |
| `setStatus` (mode, model, memory, …) and the model | the composer's status bar; the model chip opens the model picker |
| `select` / `confirm` / `input` dialogs | asked in the composer's seat: `questions` chips, Yes/No buttons, a field |
| structured `question` requests (several questions, multi-select, Other) | Tern's `questions` list/inline node in the composer |
| background shells and detached eval cells | `omp.hud.jobs` lines above the composer and job cards in the tray |
| subagents and jobs over time | Tern's `omp.tray` cards, `/agents`, and the Work Tape overlay (`fleet.tape`) |
| notices, retries, compaction, extension errors, recovery diagnostics | warning, error and muted notices in the transcript |
| models and thinking levels | a model `picker` with provider logos and a thinking slider |
| omo's slash commands and skills | a `/` `picker` at the caret |
| a plugin command's terminal-only argument picker (`/eni`, `/eni-style` from pi-eni) | a choice `picker` filled from the plugin's own `getArgumentCompletions`; the pick runs `/command <choice>` |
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
| SVG files by relative path | Supported | Inline image preview, a written SVG in its Write card (text included); Tern's own file preview drops SVG `<text>` |
| PNG, JPEG and WebP images | Full | Inline image with zoom action |
| Pasted images | Full | Composer attachment pill, then thumbnail in the prompt |

Markdown rendering is delegated to Tern so omo-tsp stays consistent with the rest of the Tern surface.

## Support status

This table is the current implementation boundary. `Partial` means the main path works but some data is
lost or simplified, especially when a session is reopened with `--continue`.

Last checked against omo 5.1.180 with a real model: prompts and streaming, tool cards, diffs, background subagent
batches, structured questions, the model picker, `--continue` and `/resume`, images and background shells. Its
`rpc.md` keeps every command omo-tsp sends since 5.1.149; what it adds (`quiescence`, `cancel_for_run`,
`list_session_spawns`, `retryReasons`, worktree/branch fields) is not used. Compaction, model fallback, `/fork`,
`/tree`, `/clone`, plugin screens and the resume after a Tern restart were last run for real on 5.1.149 or earlier.

| Area | Status | Current behavior | Remaining gap |
| --- | --- | --- | --- |
| Prompts, replies and streaming Markdown | Supported | Live text, paragraphs, lists, tables, links and code render natively; a reply's handoff block (`message_end.handoffs`) folds into a muted `Handoff` row naming now and next, its answer kept as text, and a restored session folds the same blocks with omo's parser rules; the connection declares the `interactive_user` role (`set_client_info`, omo 5.1.149+), so typed `prompt`/`steer`/`follow_up` count as user input and omo.js keywords (`ulw`/`ultrawork`, `team`, `hyperplan`, `mass-ulw`, `ulw-loop`/`ulw-plan`/`ulw-research`) expand as in omo's TUI | None known |
| Thinking blocks | Supported | Live `Thinking…` section, then collapsible `Thought for Ns`; restored sessions keep each thought's original duration (`startedAt`/`endedAt`) | None known |
| Tool cards | Supported | Status, timer, target, output and tool-specific cards | Unknown tools use a generic card |
| Tool history after `--continue` | Partial | Tool name, arguments, output, details and timing are restored when persisted | Missing fields depend on the session format |
| `read` output | Supported | File path and content appear in an expandable Read card | None known |
| Edit and write diffs | Supported | Word-level diff, path and `+N −M` summary, including restored patches | None known |
| Todo state | Supported | HUD checklist and expanded todo cards | None known |
| Subagents | Supported | Background, foreground and `tasks: [...]` batches: a row per child with model, live progress (a background child's from its task log, read only as it grows), tools, tokens, duration and result; `task_send`, `task_output` and `task_cancel` cards name their subagent and update its row | None known |
| Questions and dialogs | Supported | Select, confirm, input, editor and structured `question` dialogs in the composer (`grant_select` and `question` capabilities advertised); a dialog omo-tsp cannot draw is shown with its text and waits for you to dismiss it, never answered for you; a digit picks its choice at once, and text typed right after it (`2nd one, please`) takes the digit back as the start of a typed answer; a question that times out or is cancelled leaves a notice; after the last question an optional free-text comment goes with the answers (Enter sends it, Esc sends the answers without one) | None known |
| Background jobs | Supported | `background_set` and `job_widget_state` fold into `omp.hud.jobs` lines and tray cards; a job's card has an Output button whose closer look shows its widget (stage, meter, spark/bars, stat, grid, text) and its output as `omp.tray.out`, until omo drops the widget (`skipped`); an eval cell stops through `eval_cells.stop` | omo has no RPC command to stop one background shell alone |
| Subagent tray and Work Tape | Supported | `omp.tray` cards for running, failed and stopped subagents and jobs (peek, open, stop, dismiss), finished subagents grouped into one `done` card whose closer look lists each, finished jobs keeping their own card and Output; `/agents`, and the Work Tape overlay with lanes and spans | `tray.retry` has no omo equivalent: a failed lane's Retry says so |
| Recovery diagnostics | Supported | Long-context, resume-fallback and session-continuity diagnostics mirror omo's TUI notices | Other diagnostic types stay hidden |
| Tern retention | Supported | Finished top-level blocks are settled and their nodes cached until what they show changes | Tern can still drop old settled blocks under its budget |
| Models and thinking levels | Supported | Model picker whose thinking slider follows the highlighted model's own `supportedThinkingLevels`, Ctrl+P and Shift+Tab; a switch omo refuses, or a held switch it cancels (`model_change_cancelled`), restores what omo runs; fast mode shows beside the model | Fallback chains show as notices, the full failure list in a folded section |
| Retry and fallback | Supported | Retry completion, failure, fallback model and reason notices | None known |
| Compaction | Supported | Start, success, cancellation, failure and token summary notices | Requires a context large enough to trigger compaction |
| Status bar (`setStatus`) | Supported | Status chips, including pi-eni's mode pill | Widget-specific layout is separate |
| Extension widgets (`setWidget`) | Supported | String widgets, placement and action buttons | Component factory widgets are not sent in RPC |
| Editor updates (`set_editor_text`) | Supported | omo-driven composer/editor text updates | None known |
| Subagent cost updates | Supported | Subagent cost appears in the composer usage footer | None known |
| Images and pasted attachments | Supported | Attachment pills, thumbnails, zoomable images, and images a tool returns (a Read of a PNG) in its card | Tern's own file preview drops SVG `<text>`; omo-tsp's cards draw it |
| Custom extension messages | Supported | omo wake/completion messages update subagent rows; messages omo displays (`display: true`, such as a loop-guard warning) show as notices | Hidden ones are model context and stay hidden, as in omo's TUI |
| Sessions (`/sessions`, `/resume`, `/new`) | Supported | Saved sessions of this folder in a picker, their times on the clock Tern reports (`hour12`); open one or start a new one; a session an extension or another connection swaps in (`session_replaced`) is followed too: its transcript, title and resume record | None known |
| Session title | Supported | The first prompt names a new session: the tab title (OSC 2) shows it at once, and the session file carries it once the turn ends (`set_session_name`); an unnamed session's tab reads `omo`, never the command that started it; commands and greetings do not name one, `/rename` overrides it, and a resumed or already-named session is left alone | omo's own auto-title never runs over rpc (its extensions write context messages, which omo reads as a resumed session), so the title comes from the prompt text, not from a model |
| Tern restart resume (OSC 7577) | Supported | Reports the current session as the pane's resume command, updated by a fresh session, `/new`, `/resume` and `--resume`; Tern reopens omo-tsp with `--session <file>` when the session daemon restarts; a user quit clears it | Tern restores after a daemon restart, not when a window reopens on a live daemon |
| Tern Reduce Motion | Supported | With Reduce Motion on (`caps.reduceMotion`, kept current by Tern's `motion` events), the working row and a live thought drop their spinner and the `Working` label stops shimmering | None known |
| Tern tab status | Supported | Program Status (OSC 7501) and progress (OSC 9;4) reports: working during a turn, blocked on a question, done or error after it | None known |
| Other omo TUI commands | Supported | omo's rpc mode refuses them as `interactive_only`, so omo-tsp runs each through its rpc equivalent | `/compact`, `/rename`, `/thinking`, `/session`, `/tree`, `/fork`, `/clone`, `/copy`, `/export`, `/trust`, `/hotkeys`, `/help`, `/exit`, `/quit`; `/login`, `/settings` and the other terminal-only screens show where to run them |
| Shell commands | Supported | `!command` runs in omo's shell and its output reaches the model on the next prompt; `!!command` keeps the output from the model; Esc stops it | None known |
| `/` commands and skills | Supported | `/` opens the command picker at the start of the draft; mid-sentence it offers skills and inserts `$skill:name`, which omo expands; the skills a prompt expanded show as a muted notice (`skill_invocation`) | None known |
| Session stats | Supported | The context meter and cost update after each assistant message during a turn, not only when it settles | None known |
| Composer extras | Supported | Plain text, paste, `/` commands, `!command`, `@` file search and Tab path completion | None known |
| Queued messages | Supported | While omo works, Enter steers and Alt+Enter queues a follow-up; queued messages show above the composer with ✎ to edit in place and × to remove; Alt+Up or an interrupt brings them back to the composer | None known |
| pi plugin screens | Supported | A bare plugin command opens the arguments the plugin itself offers (`getArgumentCompletions`, read in a short-lived helper process); a command that draws its own terminal screen opens in plain omo in a split below | That split is a separate omo session: only what the command saves (settings, files) carries over |

## Progress

Phase 1 through Phase 4 are complete. The current remaining work and fixture matrix are maintained in
[ROADMAP.md](ROADMAP.md).

- Complete: session history restoration
- Complete: live omo surface, Read output, widgets, editor updates and subagent cost
- Complete: compaction, retry and fallback notices
- Complete: RPC fixtures and compatibility snapshots
- Complete: `/sessions`, `/resume` and `/new`
- Complete: preserve unknown extension UI metadata (every field, one notice per kind kept current)
- Complete: the other omo TUI commands, run through their rpc equivalents
- Complete: steer and follow-up queue with the queued-message list
- Complete: no dialog is answered on your behalf
- Complete: `!command` and `!!command`
- Complete: `/` commands and `$skill:name` mid-sentence
- Complete: composer extras (`@` file search, Tab path completion)
- Complete: plugin argument lists read from the plugin itself
- Complete: plugin screens drawn with `ctx.ui.custom()` open in plain omo in a split
- Complete: `omo --resume`, subagent progress, keyboard shortcuts, image previews and the optional items
- Complete: Tern 1.0.1 alignment (picker token anchors, image bounds, session-scoped models, Tern `error`/`gone`/`focus`)
- Complete: structured `question` dialogs, background jobs, subagent/job tray, Work Tape and `/agents`
- Complete: Tern restart resume (OSC 7577) follows the current session through `/new`, `/resume` and `--resume`
- Complete: second review (issues #2–#8): per-model thinking levels, job widgets in the tray, switch rollback, live stats, handoffs, skills, fast mode, the done card and `tray.retry`
- Complete: issue #9: `interactive_user` via `set_client_info`, so `ulw` and the other keyword expansions fire

Every roadmap item is done; see [ROADMAP.md](ROADMAP.md) for what each one covers.

Every node carries omp's role vocabulary (`omp.user`, `omp.assistant`, `omp.thinking`, `omp.tool.<name>`,
`omp.run`, `omp.editor`, `omp.composer.*`, `omp.welcome`, `omp.turn.usage`), so Tern's built-in omp
stylesheets draw omo with omp's look: the composer card with its model chip, context meter and send button,
run boxes for `bash`/`eval`, and the per-turn time and token footer.

## Quick start

```sh
bun install
bun src/main.ts [omo args…]      # e.g. --continue, --session <file>, --model <id>
```

Every argument goes to `omo --mode rpc`; a resumed session's history is drawn on start. `-r`/`--resume` is the
exception: omo-tsp opens its own session picker on start instead. Outside Tern (no TSP handshake), `omo-tsp`
falls back to running omo with the same arguments.

For the local Tern shortcut, the shell function routes session options such as `omo --continue` and
`omo --resume` to this client. A plain message, `omo update` and `-p` remain with the original omo CLI.

### As an omo plugin

```sh
omo install git:git@github.com:Puri12/omo-tsp-plugin
```

From a local clone, install the dependencies first; omo does that only for git and npm sources:

```sh
bun install
omo install /path/to/this/folder
```

In a Tern pane, `omo` then opens omo-tsp, with or without `-c`, `-r`, `--session`, `--model`, `--provider` and
`--thinking`. Everything else (a message, `-p`, `omo update`), and every start outside Tern, stays in omo.
`OMO_TSP=0 omo` opens omo's own screen; `omo remove` with the same source uninstalls the plugin.

The plugin replaces the starting omo process with omo-tsp, so these differ from running omo-tsp directly:

- The start takes about 0.3 s longer, since omo loads once before it hands over.
- Tern cannot resume the session by itself after a restart: omo takes the resume token (OSC 7577) before plugins load.
- `omo -c` in a folder with no saved session stays in omo.
- On Windows omo keeps its own screen, because a running process cannot be replaced there.
- Opening a saved session relies on omo's `session-holders/*/start.claim` file, which omo does not document. Check
  `omo -c` after an omo update.

| Key | Does |
| --- | --- |
| Enter | Send; while omo works, steer the running turn |
| Alt+Enter (while omo works) | Queue a follow-up, sent after omo finishes all its work |
| Shift+Enter, Alt+Enter (idle) | New line |
| Alt+↑ | Bring queued messages back to the composer |
| Esc | Interrupt the running turn; queued messages return to the composer |
| ↑ (empty draft) | Recall the last prompt |
| `/` | Command picker: ↑↓ to move, Tab or Enter to complete, Esc to dismiss |
| `@` | File picker over the project's files and folders; a picked folder opens the next level |
| Tab (on a path) | Completes a path-like word (`src/ma`, `./RE`, `~/`); several matches open a list |
| Ctrl+L | Model picker: type to search, Alt+←/→ for thinking, Enter to switch |
| Ctrl+P, Shift+Tab | Next scoped model, next thinking level |
| Ctrl+G | Edit the draft in `$VISUAL`/`$EDITOR` in a Tern split (else a Tern file block) |
| `?` (empty draft), `/hotkeys` | Keyboard shortcut list |
| `/sessions`, `/resume` | Session picker: the saved sessions of this folder, newest first; Enter opens one |
| `/new` | Start a new session |
| `/compact`, `/rename`, `/thinking`, `/session`, `/copy`, `/export` | omo's session commands, run through rpc; `/copy` copies through OSC 52 |
| `/fork`, `/tree`, `/clone`, `/trust` | Pick an earlier prompt, a point in the session tree, or a trust choice; `/fork` and `/tree` put the chosen prompt back in the composer |
| `/agents` | Subagents and background jobs: moves focus to the tray when it has cards, else opens a list |
| `/hotkeys`, `/help` | Show the keyboard shortcuts |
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

Then send `tools`, `agents`, `ask`, `question`, `jobs`, `errors` or `stream`.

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
| `src/fleet.ts` | subagent/job tray, `omp.hud.jobs` lines and the Work Tape overlay |
| `src/questions.ts` | structured `question` request state and answers |
| `src/format.ts` | shared number formatting (`12K`, `1.5M`) |
| `src/diff.ts` | edit and write summaries |
| `src/picker.ts` | command, model, thinking and choice pickers |
| `src/commands.ts` | omo TUI commands run through rpc |
| `src/title.ts` | the automatic session title taken from the first prompt |
| `src/files.ts` | project files for `@` and folder entries for Tab |
| `src/arguments.ts`, `src/completion-host.ts` | plugin argument lists, read in a short-lived Bun process |
| `src/paste.ts` | pasted image data and attachment handling |
| `test/` | deterministic transcript, view, picker, diff and paste coverage |
| `test/fixtures/fake-omo.ts` | `tools`, `agents`, `ask`, `question`, `jobs`, `errors`, `stream`, `lifecycle` and `replaced` event scenarios |

## License

MIT
