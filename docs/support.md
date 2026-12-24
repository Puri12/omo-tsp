# What omo-tsp shows and supports

Back to the [README](../README.md). 한국어: [support.ko.md](support.ko.md)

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
| Tern restart resume (OSC 7577) | Supported | Reports the current session as the pane's resume command, updated by a fresh session, `/new`, `/resume` and `--resume`; Tern reopens omo-tsp with `--session <file>` when the session daemon restarts; a user quit clears it | Tern restores after a daemon restart, not when a window reopens on a live daemon; not available when the omo plugin opened omo-tsp |
| Tern Reduce Motion | Supported | With Reduce Motion on (`caps.reduceMotion`, kept current by Tern's `motion` events), the working row and a live thought drop their spinner and the `Working` label stops shimmering | None known |
| Tern tab status | Supported | Program Status (OSC 7501) and progress (OSC 9;4) reports: working during a turn, blocked on a question, done or error after it | None known |
| Other omo TUI commands | Supported | omo's rpc mode refuses them as `interactive_only`, so omo-tsp runs each through its rpc equivalent | `/compact`, `/rename`, `/thinking`, `/session`, `/tree`, `/fork`, `/clone`, `/copy`, `/export`, `/trust`, `/hotkeys`, `/help`, `/exit`, `/quit`; `/login`, `/settings` and the other terminal-only screens show where to run them |
| Shell commands | Supported | `!command` runs in omo's shell and its output reaches the model on the next prompt; `!!command` keeps the output from the model; Esc stops it | None known |
| `/` commands and skills | Supported | `/` opens the command picker at the start of the draft; mid-sentence it offers skills and inserts `$skill:name`, which omo expands; the skills a prompt expanded show as a muted notice (`skill_invocation`) | None known |
| Session stats | Supported | The context meter and cost update after each assistant message during a turn, not only when it settles | None known |
| Composer extras | Supported | Plain text, paste, `/` commands, `!command`, `@` file search and Tab path completion | None known |
| Queued messages | Supported | While omo works, Enter steers and Alt+Enter queues a follow-up; queued messages show above the composer with ✎ to edit in place and × to remove; Alt+Up or an interrupt brings them back to the composer | None known |
| pi plugin screens | Supported | A bare plugin command opens the arguments the plugin itself offers (`getArgumentCompletions`, read in a short-lived helper process); a command that draws its own terminal screen opens in plain omo in a split below | That split is a separate omo session: only what the command saves (settings, files) carries over |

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

Every node carries omp's role vocabulary (`omp.user`, `omp.assistant`, `omp.thinking`, `omp.tool.<name>`,
`omp.run`, `omp.editor`, `omp.composer.*`, `omp.welcome`, `omp.turn.usage`), so Tern's built-in omp
stylesheets draw omo with omp's look: the composer card with its model chip, context meter and send button,
run boxes for `bash`/`eval`, and the per-turn time and token footer.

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
