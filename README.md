# omo-tsp

[omo](https://omo.dev) as a native [Tern](https://tern.so) chat: install it as an omo plugin, and `omo` opens it in Tern.

[한국어](README.ko.md) · [What is supported](docs/support.md) · [Roadmap](ROADMAP.md)

![omo-tsp in Tern: tool cards, a thought, a reply and a two-part question](docs/screenshot.png)

*Demo data from the test fixture.*

omo itself is unchanged and does all the work. omo-tsp replaces its terminal screen with Tern's own chat elements:

- replies as live Markdown, with tool cards, word-level diffs and thinking in foldable rows
- questions as buttons and fields, the model and thinking level in a picker
- subagents and background jobs in Tern's tray, the todo list above the composer
- pasted images, `@` file search, `/` commands and queued messages

## Install

You need Tern and omo on Linux or macOS. Checked on Linux with omo 5.1.180 and 5.1.188; macOS is untested.

```sh
omo install git:github.com/Puri12/omo-tsp
```

Open a Tern pane and run `omo`. To uninstall, run `omo remove git:github.com/Puri12/omo-tsp`.

## What opens where

| You run | Opens |
| --- | --- |
| `omo`, with or without `-c`, `-r`, `--session`, `--model`, `--provider`, `--thinking` | omo-tsp |
| `omo "a message"`, `omo -p`, `omo update` and everything else | omo |
| anything outside Tern | omo |
| `OMO_TSP=0 omo` | omo's own screen, in Tern too |

## Limits of the plugin

- **No automatic resume after a Tern restart.** omo takes Tern's resume token before plugins load. Run `omo -c`, or
  start omo-tsp [without the plugin](#run-it-without-the-plugin), which does resume.
- **Windows keeps omo's own screen**, because a running process cannot be replaced there.
- **Starting takes about 0.3 s longer**, since omo loads once before it hands over.
- `omo -c` in a folder with no saved session stays in omo.
- Saved sessions rely on omo's undocumented `session-holders/*/start.claim` file, so check `omo -c` after an omo update.

[docs/support.md](docs/support.md) lists every feature with its remaining gaps.

## Keys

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
| Ctrl+C | Interrupt, else clear the draft, else quit |
| Ctrl+D (empty draft), `/exit` | Quit |

## Commands

| Command | Does |
| --- | --- |
| `/sessions`, `/resume` | Session picker: the saved sessions of this folder, newest first; Enter opens one |
| `/new` | Start a new session |
| `/compact`, `/rename`, `/thinking`, `/session`, `/copy`, `/export` | omo's session commands, run through rpc; `/copy` copies through OSC 52 |
| `/fork`, `/tree`, `/clone`, `/trust` | Pick an earlier prompt, a point in the session tree, or a trust choice; `/fork` and `/tree` put the chosen prompt back in the composer |
| `/agents` | Subagents and background jobs: moves focus to the tray when it has cards, else opens a list |
| `!command`, `!!command` | Run a shell command; `!!` keeps its output from the model |

omo's own slash commands, plugin commands and skills are in the `/` picker too.

## Run it without the plugin

This needs [Bun](https://bun.sh):

```sh
git clone https://github.com/Puri12/omo-tsp && cd omo-tsp
bun install
bun src/main.ts [omo options]      # e.g. --continue, --session <file>, --model <id>
```

`-r`/`--resume` opens omo-tsp's own session picker. Outside Tern it runs omo with the same options. To use this clone
as the plugin, run `omo install /path/to/omo-tsp` after `bun install`; omo installs dependencies only for git and npm
sources.

| Variable | Does |
| --- | --- |
| `OMO_TSP=0` | Turns the plugin off for that start |
| `OMO_TSP_COMMAND` | The omo executable to run (default `omo`; with the plugin, the installed omo) |
| `TERN_TSP_RECORD=<file>` | Records every message to and from Tern as JSONL |

## How it works

![omo-tsp architecture](docs/architecture.svg)

omo-tsp starts `omo --mode rpc`, folds its JSONL events into a transcript, and draws that as Tern Surface Protocol
nodes through [`@stencil-hq/tern`](https://github.com/stencil-hq/tern-sdk). Keys, pastes and answers go back to omo as
RPC commands. The plugin only replaces the starting omo process with omo-tsp.

`omo-acp` puts omo inside Tern's generic ACP chat instead. omo-tsp owns the whole screen, so tools, diffs, dialogs and
model controls stay native instead of becoming text.

## Develop

```sh
bun test
bun run typecheck
```

`test/fixtures/fake-omo.ts` stands in for omo, so every view can be opened in Tern without a model:

```sh
OMO_TSP_COMMAND=test/fixtures/fake-omo.ts bun src/main.ts
```

Then send `tools`, `agents`, `ask`, `question`, `jobs`, `errors`, `stream`, `lifecycle` or `replaced`.

| File | Responsibility |
| --- | --- |
| `src/main.ts` | Tern connection, omo lifecycle, input and UI response routing |
| `src/plugin.ts`, `src/handoff.ts` | the omo plugin: which `omo` starts become omo-tsp, and the switch itself |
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
