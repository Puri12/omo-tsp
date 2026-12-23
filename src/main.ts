#!/usr/bin/env bun
import { execFile, spawn } from 'node:child_process';
import { unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { connect, type Key, type TspEvent } from '@stencil-hq/tern';
import pkg from '../package.json' with { type: 'json' };
import { editDraft, type Editable } from './draft.ts';
import {
   commandPicker,
   commandToken,
   completeCommand,
   modelPicker,
   PICKER_ID,
   pickerEvent,
   pickerKey,
   setCommandToken,
   type Picker,
   type PickerOutcome,
   choicePicker,
   listPicker,
   pathPicker,
   type CommandPicker,
   type CommandToken,
   sessionPicker,
   TUI_ONLY_COMMANDS,
} from './picker.ts';
import { ClipboardPaste, DISABLE_PASTE_EVENTS, ENABLE_PASTE_EVENTS, PasteFilteredInput } from './paste.ts';
import { OmoRpc, type UiResponse } from './rpc.ts';
import { followTaskLog, forgetTaskLog, listSessions, shouldFollowReplacement, taskLogCursor, type TaskLogCursor } from './sessions.ts';
import { resumeArgs, resumeSequence, type ResumeReport } from './resume.ts';
import { autoTitle, tabTitle } from './title.ts';
import { argumentChoices, extensionCommand } from './arguments.ts';
import { pathEntries, projectFiles } from './files.ts';
import { HOTKEYS, commandsAfter, forkItems, parseLocal, sessionSummary, showsSomething, treeItems, trustItems, widgetCommand, type LocalCommand } from './commands.ts';
import { TAPE_ID, TRAY_ID, fleetItems, trayAction as applyTrayAction, type TrayState } from './fleet.ts';
import { changesStats, debounced } from './stats.ts';
import { loadFastMode, modelChangeCancelled, resyncModel, switchModel, switchThinking } from './switch.ts';
import { currentQuestion, digitsToText, openComment, pickDigit, questionAnswers, questionResponse, setPicked, setQuestionStep, type QuestionDialog } from './questions.ts';
import { CLEAR_STATUS, runState, statusSequence, turnEnd, type TurnEnd } from './status.ts';
import {
   applyEvent,
   applySessionStats,
   applyTaskLogCount,
   applyUiRequest,
   emptyTranscript,
   loadMessages,
   modelRef,
   notice,
   queuedInputs,
   shellBlock,
   finishShell,
   type Dialog,
   type MessageImage,
   type Transcript,
} from './transcript.ts';
import {
   ATTACHMENT_PREFIX,
   COMPOSER_ID,
   DEQUEUE_ACTION_PREFIX,
   EDIT_QUEUED_ACTION_PREFIX,
   DISMISS_ACTION,
   DIALOG_EDITOR_ID,
   DIALOG_ID,
   INTERRUPT_ACTION,
   MODEL_CHIP_ACTION,
   SUBMIT_ACTION,
   questionInputId,
   settleKey,
   view,
   type Draft,
} from './view.ts';

const FRAME_MS = 16;
const UNDO_DEPTH = 100;
/** How long the `@` file list is reused before the project is listed again. */
const FILES_FRESH_MS = 10_000;
/** How often a running background subagent's task log is read for its progress. */
const TASK_LOG_MS = 1500;
/** How many times a surface Tern dropped is opened again before omo-tsp stops trying. */
const REOPEN_LIMIT = 3;

// The omo plugin runs omo-tsp on omo's own binary with this set; the omo started below must be omo again.
delete process.env.BUN_BE_BUN;

const args = process.argv.slice(2);
const command = process.env.OMO_TSP_COMMAND ?? 'omo';
/** `-r`/`--resume` is omo's terminal session picker; omo-tsp opens its own instead, so omo's rpc mode never sees it. */
const RESUME_FLAGS = new Set(['-r', '--resume']);
const resume = args.some(arg => RESUME_FLAGS.has(arg));
const omoArgs = args.filter(arg => !RESUME_FLAGS.has(arg));

let onPastePacket: (packet: string) => void = () => {};
const session = await connect({
   app: 'omo',
   version: pkg.version,
   features: ['edit', 'undo', 'send'],
   input: new PasteFilteredInput(process.stdin, packet => onPastePacket(packet)),
   exitHooks: true,
});

if (!session) {
   const child = spawn(command, args, { stdio: 'inherit' });
   child.on('exit', code => process.exit(code ?? 1));
   child.on('error', error => {
      console.error(`omo-tsp: cannot start ${command}: ${error.message}`);
      process.exit(127);
   });
} else {
   // omo-tsp reports how to resume itself, so nothing it starts (omo, editors, splits) may report over it.
   const resumeToken = process.env.OSC7577_TOKEN;
   delete process.env.OSC7577_TOKEN;
   let reportedSession: string | undefined;
   const reportResume = (report: ResumeReport): void => {
      if (resumeToken) process.stdout.write(resumeSequence(resumeToken, process.pid, Math.floor(Date.now() / 1000), report));
   };
   // The published SDK (0.2.0) cannot send `chat: true`; Tern reads the `omp.session` role as a chat session.
   const surfaceOptions = { id: 'omo', mode: 'inline', role: 'omp.session', title: 'omo' } as const;
   let surface = session.open(surfaceOptions);
   let reopened = 0;
   /** What each finished top-level block showed when it was last settled (`settleKey`). */
   const settled = new Map<string, string>();
   /** Tern's rejections already shown, so one repeated every frame shows once. */
   const rejections = new Set<string>();
   /** What Tern draws beyond v1; a `features` event replaces it (the tray goes while Tern's Agents tray setting is off). */
   let features = new Set<string>(session.caps.features);
   const tray: TrayState = { dismissed: new Set(), focus: 0, tape: false };
   let transcript: Transcript = { ...emptyTranscript(), hour12: session.caps.hour12 };
   const draft: Draft = { text: '', cursor: 0, images: [] };
   const blobs = new Map<string, string>();
   const blobOf = (image: MessageImage): string => {
      let id = blobs.get(image.data);
      if (id === undefined) {
         id = session.blob(Buffer.from(image.data, 'base64'), image.mimeType);
         blobs.set(image.data, id);
      }
      return id;
   };
   const history: string[] = [];
   const undo = new Map<string, Editable[]>();
   let picker: Picker | undefined;
   /** The queued input the composer is editing, with the draft it set aside. */
   let editingQueued: { id: string; mode: 'steer' | 'followUp'; aside: string } | undefined;
   let commandPickerDismissed = false;
   let commands: unknown;
   let files: { at: number; list: string[] } | undefined;
   let sessionFile: string | undefined;
   let ready = false;
   let exited = false;
   let focused: string | null | undefined;
   let reportedTitle: string | undefined;
   /** The name the first prompt earns once its turn ends; omo's own auto-title never runs over rpc. */
   let pendingTitle: string | undefined;
   let lastTurn: TurnEnd | undefined;
   /** The extension command omo just resolved, and whether it showed anything before its prompt answered. */
   let commandShown: { name: string; answered: boolean } | undefined;
   let reportedStatus: string | undefined;
   let timer: ReturnType<typeof setTimeout> | undefined;
   /** omo-tsp's own `new_session`/`switch_session`/`fork`/`clone` request is in flight. */
   let replacing = false;

   /** The text field the first dialog shows, with its node id: an input or editor dialog's, or a question's Other field. */
   const dialogField = (): { id: string; field: Editable } | undefined => {
      const dialog = transcript.dialogs[0];
      if (dialog?.method === 'input' || dialog?.method === 'editor') return { id: DIALOG_EDITOR_ID, field: dialog };
      if (dialog?.method === 'question' && dialog.stage === 'comment') return { id: DIALOG_EDITOR_ID, field: dialog.comment };
      const question = dialog?.method === 'question' ? currentQuestion(dialog) : undefined;
      return question && dialog ? { id: questionInputId(question.id), field: dialog as QuestionDialog } : undefined;
   };

   /** Text is about to enter `field`: digits just pressed as a question's picks become its start; returns their length. */
   const startText = (field: Editable): number => {
      const dialog = transcript.dialogs[0];
      return dialog?.method === 'question' && field === dialog ? digitsToText(dialog) : 0;
   };

   /** Hints Tern that finished blocks will not change, so its retention may trim old ones; again after one changes. */
   const settleBlocks = (): void => {
      const ops: ['settle', string][] = [];
      for (const block of transcript.blocks) {
         const key = settleKey(block);
         if (key === undefined || settled.get(block.id) === key) continue;
         settled.set(block.id, key);
         ops.push(['settle', `main.${block.id}`]);
      }
      if (ops.length) surface.send(ops);
   };

   const render = (): void => {
      timer = undefined;
      if (editingQueued && !transcript.queue.some(input => input.id === editingQueued?.id)) editingQueued = undefined;
      const fleet = features.has('tray') ? tray : undefined;
      surface.render(view({ transcript, draft, ready, now: Date.now(), cwd: process.cwd(), picker, blobOf, editingQueued: editingQueued?.id, tray: fleet, jobs: features.has('jobs'), reduceMotion: session.caps.reduceMotion }));
      settleBlocks();
      const focus = picker && picker.kind !== 'command' ? null : (dialogField()?.id ?? COMPOSER_ID);
      if (focus !== focused) surface.focus((focused = focus));
      const title = tabTitle(transcript.title, pendingTitle);
      if (title !== reportedTitle) process.stdout.write(`\x1b]2;${(reportedTitle = title)}\x07`);
      const status = statusSequence(runState(transcript, lastTurn));
      if (status !== reportedStatus) process.stdout.write((reportedStatus = status));
   };
   const schedule = (): void => {
      timer ??= setTimeout(render, FRAME_MS);
   };
   render();

   const clipboard = new ClipboardPaste({
      write: data => process.stdout.write(data),
      text: text => {
         const { id, field } = dialogField() ?? { id: COMPOSER_ID, field: draft };
         startText(field);
         remember(id, field);
         field.text = field.text.slice(0, field.cursor) + text + field.text.slice(field.cursor);
         field.cursor += text.length;
         schedule();
      },
      image: image => {
         draft.images.push({ data: image.data, mimeType: image.mimeType });
         schedule();
      },
      status: message => {
         notice(transcript, message, 'warning');
         schedule();
      },
   });
   onPastePacket = packet => clipboard.handle(packet);
   process.stdout.write(ENABLE_PASTE_EVENTS);

   const report = (action: string) => (error: unknown) => {
      notice(transcript, `${action} failed: ${(error as Error).message}`, 'error');
      schedule();
   };

   execFile(command, ['--version'], (error, stdout) => {
      const version = error ? undefined : /\d+\.\d+\.\d+/.exec(stdout)?.[0];
      if (version) {
         transcript.version = version;
         schedule();
      }
   });

   let statsRpc: OmoRpc | undefined;
   const stats = debounced(() =>
      statsRpc
         ?.getSessionStats()
         .then(data => {
            applySessionStats(transcript, data);
            schedule();
         })
         .catch(report('Reading session stats'))
   );
   const refreshStats = (omo: OmoRpc): void => {
      statsRpc = omo;
      stats.now();
   };

   /** Draws omo's current session; `replace` starts from an empty transcript, keeping extension status chips. */
   const loadSession = async (omo: OmoRpc, replace: boolean): Promise<void> => {
      const state = (await omo.getState()) as {
         model?: unknown;
         thinkingLevel?: string;
         sessionName?: string;
         sessionFile?: string;
         isStreaming?: boolean;
         fastMode?: boolean;
         ordered?: unknown;
         pendingDialogs?: unknown;
         pendingQuestions?: unknown;
      };
      // Status chips and widgets belong to the running extensions, not the session: they stay across a switch, as
      // in omo's TUI, until an extension changes them.
      if (replace) {
         transcript = { ...emptyTranscript(), status: transcript.status, widgets: transcript.widgets, version: transcript.version, hour12: session.caps.hour12 };
         commands = undefined;
         settled.clear();
      }
      transcript.model = modelRef(state.model);
      transcript.thinking = state.thinkingLevel;
      loadFastMode(transcript, state, omo, schedule);
      transcript.title = state.sessionName;
      pendingTitle = undefined;
      transcript.working = state.isStreaming === true;
      transcript.queue = queuedInputs(state.ordered);
      sessionFile = state.sessionFile;
      if (sessionFile && sessionFile !== reportedSession) {
         reportedSession = sessionFile;
         reportResume({ argv: [process.execPath, Bun.main, ...resumeArgs(omoArgs, sessionFile)], cwd: process.cwd() });
      } else if (!sessionFile && reportedSession) {
         // An unsaved session (`/new` before its first prompt) cannot be resumed; the old record would reopen another.
         reportedSession = undefined;
         reportResume('clear');
      }
      loadMessages(transcript, await omo.getMessages());
      // Dialogs raised before this client attached (or carried across a session switch) still wait for an answer.
      if (Array.isArray(state.pendingDialogs))
         for (const frame of state.pendingDialogs)
            if (typeof frame === 'object' && frame !== null) applyUiRequest(transcript, frame as Parameters<typeof applyUiRequest>[1]);
      // So do structured questions, which omo lists apart from the other dialogs.
      if (Array.isArray(state.pendingQuestions))
         for (const frame of state.pendingQuestions)
            if (typeof frame === 'object' && frame !== null) applyUiRequest(transcript, { method: 'question', ...frame, type: 'extension_ui_request' });
      refreshStats(omo);
   };

   let rpc: OmoRpc | undefined;
   try {
      rpc = await OmoRpc.start(command, omoArgs, process.cwd());
   } catch (error) {
      exited = true;
      notice(transcript, `Cannot start ${command}: ${(error as Error).message}. Press Enter to quit.`, 'error');
      schedule();
   }

   if (rpc) {
      const omo = rpc;
      omo.onEvent = event => {
         if (event.type === 'command_invocation') commandShown = { name: String((event.command as { name?: unknown } | undefined)?.name ?? ''), answered: false };
         else if (commandShown && showsSomething(event)) commandShown.answered = true;
         commands = commandsAfter(event, commands);
         if (event.type === 'session_replaced') {
            // An extension (or another connection) swapped the live session; omo pushes nothing else about it.
            if (shouldFollowReplacement({ replacing, current: sessionFile, event: { sessionFile: event.sessionFile } })) {
               lastTurn = undefined;
               loadSession(omo, true)
                  .then(() => {
                     const name = (typeof event.sessionName === 'string' && event.sessionName) || transcript.title;
                     notice(transcript, `omo switched to ${name ? `the session "${name}"` : 'another session'}.`);
                     schedule();
                  })
                  .catch(report('Loading the replaced session'));
            }
         } else if (event.type === 'extension_ui_request') {
            applyUiRequest(transcript, event);
            if (event.method === 'set_editor_text') {
               draft.text = transcript.editorText ?? '';
               draft.cursor = draft.text.length;
            }
         } else {
            applyEvent(transcript, event, Date.now());
            if (event.type === 'agent_settled') {
               lastTurn = turnEnd(transcript);
               const name = pendingTitle;
               if (!name || transcript.title) pendingTitle = undefined;
               else
                  omo.setSessionName(name)
                     .then(() => {
                        transcript.title = name;
                     })
                     .catch(report('Naming the session'))
                     .finally(() => {
                        pendingTitle = undefined;
                        schedule();
                     });
            }
            // Each assistant message moves the context meter and cost mid-turn; a manual /compact settles no turn.
            if (changesStats(event)) {
               statsRpc = omo;
               if (event.type === 'message_end') stats.request();
               else stats.now();
            }
            if (event.type === 'model_change_cancelled') {
               modelChangeCancelled(transcript, event);
               resyncModel(transcript, omo).finally(schedule);
            }
         }
         schedule();
      };
      omo.onExit = error => {
         exited = true;
         transcript.working = false;
         lastTurn = 'error';
         const tail = omo.stderrTail.slice(-5).join('\n');
         notice(transcript, `${error.message}${tail ? `\n${tail}` : ''}\nPress Enter to quit.`, 'error');
         schedule();
      };
      try {
         await loadSession(omo, false);
         ready = true;
      } catch (error) {
         report('Loading the session')(error);
      }
      schedule();
   }

   const fieldOf = (id: string): Editable | undefined => {
      if (id === COMPOSER_ID) return draft;
      const dialog = dialogField();
      return dialog?.id === id ? dialog.field : undefined;
   };

   const remember = (id: string, snapshot: Editable): void => {
      undo.set(id, [...(undo.get(id) ?? []), { text: snapshot.text, cursor: snapshot.cursor }].slice(-UNDO_DEPTH));
   };

   const edit = (id: string, field: Editable, key: Key): void => {
      const before = { text: field.text, cursor: field.cursor };
      editDraft(field, key);
      if (field.text !== before.text) remember(id, before);
   };

   const answer = (dialog: Dialog, response: UiResponse): void => {
      rpc?.respondUi(response);
      transcript.dialogs.splice(transcript.dialogs.indexOf(dialog), 1);
      undo.delete(DIALOG_EDITOR_ID);
      if (dialog.method === 'question') for (const q of dialog.questions) undo.delete(questionInputId(q.id));
      if (dialog.method === 'unsupported')
         notice(transcript, `Dismissed the ${dialog.requested} request${dialog.title ? ` "${dialog.title}"` : ''}: omo was told it was cancelled.`, 'warning');
   };

   /** omo takes the option's stable id when the request listed `optionIds`, else its label. */
   const answerSelect = (dialog: Extract<Dialog, { method: 'select' }>): void =>
      answer(dialog, { id: dialog.id, value: dialog.optionIds?.[dialog.selected] ?? dialog.options[dialog.selected] ?? '' });

   /** Moves on to the optional comment; omo refuses a reply with no answer, so one waits for an answer. */
   const finishQuestions = (dialog: QuestionDialog): void => {
      if (Object.keys(questionAnswers(dialog)).length) openComment(dialog);
      else notice(transcript, 'Pick or type an answer first, or press Esc to cancel the question.', 'warning');
   };

   /** The comment step: Enter sends answers and comment; Esc sends the answers already given, without a comment. */
   const commentKey = (dialog: QuestionDialog, key: Key): void => {
      if (key.name === 'escape' || (key.ctrl && key.name === 'c')) answer(dialog, { id: dialog.id, answers: questionAnswers(dialog) });
      else if (key.name === 'enter' && !key.shift && !key.alt) answer(dialog, questionResponse(dialog));
      else edit(DIALOG_EDITOR_ID, dialog.comment, key);
   };

   const dialogKey = (dialog: Dialog, key: Key): void => {
      if (dialog.method === 'question' && dialog.stage === 'comment') return commentKey(dialog, key);
      const cancel = (): void => answer(dialog, { id: dialog.id, cancelled: true });
      if (key.name === 'escape' || (key.ctrl && key.name === 'c')) return cancel();
      switch (dialog.method) {
         case 'select': {
            const digit = Number(key.text);
            if (key.name === 'up') dialog.selected = Math.max(0, dialog.selected - 1);
            else if (key.name === 'down') dialog.selected = Math.min(dialog.options.length - 1, dialog.selected + 1);
            else if (Number.isInteger(digit) && digit >= 1 && digit <= dialog.options.length) dialog.selected = digit - 1;
            else if (key.name === 'enter') answerSelect(dialog);
            return;
         }
         case 'question': {
            const question = currentQuestion(dialog);
            const last = dialog.step >= dialog.questions.length - 1;
            if (key.name === 'tab') setQuestionStep(dialog, dialog.step + (key.shift ? -1 : 1));
            else if (key.name === 'enter' && !key.shift && !key.alt) {
               if (last) finishQuestions(dialog);
               else setQuestionStep(dialog, dialog.step + 1);
            } else if (question && !pickDigit(dialog, key)) {
               if ((key.text !== undefined || key.name === 'enter') && !key.ctrl && !key.meta) startText(dialog);
               else dialog.digits = undefined;
               edit(questionInputId(question.id), dialog, key);
            }
            return;
         }
         case 'confirm':
            if (key.name === 'enter' || key.text === 'y') answer(dialog, { id: dialog.id, confirmed: true });
            else if (key.text === 'n') answer(dialog, { id: dialog.id, confirmed: false });
            return;
         case 'input':
         case 'editor':
            if (key.name === 'enter' && !key.shift && !key.alt) answer(dialog, { id: dialog.id, value: dialog.text });
            else edit(DIALOG_EDITOR_ID, dialog, key);
            return;
         case 'unsupported':
            if (key.name === 'enter') cancel();
      }
   };

   const openModelPicker = async (): Promise<void> => {
      if (!rpc || exited) return;
      const [models, levels] = await Promise.all([rpc.getAvailableModels(), rpc.getThinkingLevels()]);
      picker = modelPicker(models, transcript.model, levels, transcript.thinking);
      schedule();
   };

   const openSessionPicker = async (): Promise<void> => {
      if (!rpc || exited) return;
      if (!sessionFile) {
         notice(transcript, 'This session is not saved, so there are no saved sessions to list.', 'warning');
         schedule();
         return;
      }
      picker = sessionPicker(await listSessions(dirname(sessionFile)), sessionFile, session.caps.hour12);
      schedule();
   };
   if (resume && ready) openSessionPicker().catch(report('Listing sessions'));

   /** How far each running background subagent's task log has been read. */
   const taskLogs = new Map<string, TaskLogCursor>();
   /** A background subagent reports nothing over rpc while it works, so its task log is read instead. */
   const followTaskLogs = async (): Promise<void> => {
      const runs = transcript.blocks.flatMap(b => (b.kind === 'tool' && b.status !== 'running' && b.agents?.filter(run => run.status === 'running')) || []);
      const running = new Set(runs.map(run => run.taskId));
      for (const id of taskLogs.keys())
         if (!running.has(id)) {
            taskLogs.delete(id);
            forgetTaskLog(id);
         }
      let changed = false;
      for (const run of runs) {
         let cursor = taskLogs.get(run.taskId);
         if (!cursor) taskLogs.set(run.taskId, (cursor = taskLogCursor()));
         if ((await followTaskLog(sessionFile, run.taskId, cursor)) && applyTaskLogCount(run, cursor)) changed = true;
      }
      if (changed) schedule();
   };
   const taskLogTimer = setInterval(() => followTaskLogs().catch(report('Reading subagent progress')), TASK_LOG_MS);

   /** Opens another session in omo; false when nothing changed (omo not running, or an extension kept the session). */
   const replaceSession = async (open: (omo: OmoRpc) => Promise<unknown>): Promise<boolean> => {
      if (!rpc || exited) return false;
      let result: { cancelled?: boolean } | null;
      replacing = true;
      try {
         result = (await open(rpc)) as { cancelled?: boolean } | null;
      } finally {
         replacing = false;
      }
      if (result?.cancelled) notice(transcript, 'An extension kept the current session open.', 'warning');
      else {
         lastTurn = undefined;
         await loadSession(rpc, true);
      }
      schedule();
      return !result?.cancelled;
   };

   const folderOf = (token: CommandToken): string => token.query.slice(0, token.query.lastIndexOf('/') + 1);

   const tokenPicker = async (token: CommandToken): Promise<CommandPicker | undefined> => {
      if (token.kind === 'path') return pathPicker(pathEntries(token.query, process.cwd()), token);
      if (token.kind === 'file') {
         if (!files || Date.now() - files.at > FILES_FRESH_MS) files = { at: Date.now(), list: await projectFiles(process.cwd()) };
         return pathPicker(files.list, token);
      }
      if (!rpc) return undefined;
      commands ??= await rpc.getCommands();
      return commandPicker(commands, token);
   };

   /** Keeps the inline picker on the word at the cursor: a `/command`, an `@file`, or the path Tab opened it on. */
   const syncCommandPicker = async (): Promise<void> => {
      const pathMode = picker?.kind === 'command' && picker.token.kind === 'path';
      const token = commandToken(draft.text, draft.cursor, pathMode);
      if (token === undefined) commandPickerDismissed = false;
      if (token === undefined || commandPickerDismissed || !rpc) {
         if (picker?.kind === 'command') picker = undefined;
         return;
      }
      if (picker?.kind === 'command') {
         const same = picker.token.kind === token.kind && picker.token.inline === token.inline && (token.kind !== 'path' || folderOf(picker.token) === folderOf(token));
         if (same) return setCommandToken(picker, token);
      } else if (picker) return;
      const next = await tokenPicker(token);
      const current = commandToken(draft.text, draft.cursor, pathMode);
      if (next && current?.kind === token.kind && !commandPickerDismissed && (!picker || picker.kind === 'command')) {
         setCommandToken(next, current);
         picker = next;
      }
      schedule();
   };

   const openHotkeys = (): void => {
      const items = HOTKEYS.split('\n').map((line, at) => {
         const split = line.indexOf(': ');
         return { id: String(at), label: line.slice(0, split), detail: line.slice(split + 2) };
      });
      picker = listPicker('hotkeys', items);
   };

   const cycleModel = async (): Promise<void> => {
      const result = (await rpc?.cycleModel()) as { model?: { provider?: string; id?: string; name?: string }; thinkingLevel?: string } | null;
      if (!result?.model?.provider || !result.model.id)
         return void notice(transcript, 'Ctrl+P cycles through the scoped models, and none are set. Scope them with /scoped-models in plain omo (the enabledModels setting), or pick any model with Ctrl+L.', 'warning');
      transcript.model = { provider: result.model.provider, id: result.model.id, name: result.model.name };
      if (result.thinkingLevel) transcript.thinking = result.thinkingLevel;
   };

   const cycleThinking = async (): Promise<void> => {
      const result = (await rpc?.cycleThinkingLevel()) as { level?: string } | null;
      if (!result?.level) return void notice(transcript, 'This model has no thinking levels.', 'warning');
      transcript.thinking = result.level;
   };

   /**
    * Ctrl+G: the draft in a file beside this block, in `$VISUAL`/`$EDITOR` (a terminal editor, so in a Tern split)
    * or else in a Tern file block; what the file holds when the editor closes becomes the draft.
    */
   const editExternally = async (): Promise<void> => {
      const file = join(tmpdir(), `omo-tsp-draft-${process.pid}-${Date.now()}.md`);
      await Bun.write(file, draft.text);
      const tern = process.env.TERN_EXE ?? 'tern';
      const editor = process.env.VISUAL || process.env.EDITOR;
      const pane = process.env.TERN_PANE;
      try {
         if (editor && pane) {
            const split = Bun.spawn([tern, 'split', pane, 'right', '--json', '--', 'sh', '-c', `${editor} "$1"`, 'sh', file], { stdout: 'pipe', stderr: 'pipe' });
            const out = await new Response(split.stdout).text();
            const block = (JSON.parse(out.slice(out.indexOf('{'))) as { block?: unknown }).block;
            await Bun.spawn([tern, 'wait', String(block)], { stdout: 'ignore', stderr: 'ignore' }).exited;
         } else await Bun.spawn([tern, 'open', '--split', 'right', '--wait', file], { stdout: 'ignore', stderr: 'ignore' }).exited;
         remember(COMPOSER_ID, draft);
         draft.text = (await Bun.file(file).text()).replace(/\n$/, '');
         draft.cursor = draft.text.length;
      } finally {
         await unlink(file).catch(() => undefined);
         schedule();
      }
   };

   /** Tab on a path-like word: one match completes it, several open the list. */
   const completePath = (): void => {
      const token = commandToken(draft.text, draft.cursor, true);
      if (!token) return;
      const entries = pathEntries(token.query, process.cwd());
      if (entries.length === 1 && entries[0] !== token.query) {
         remember(COMPOSER_ID, draft);
         Object.assign(draft, completeCommand(draft.text, token, entries[0] ?? ''));
      } else if (entries.length) {
         commandPickerDismissed = false;
         picker = pathPicker(entries, token);
      }
   };

   const pickerOutcome = (outcome: PickerOutcome): void => {
      switch (outcome.type) {
         case 'close':
            if (picker?.kind === 'command') commandPickerDismissed = true;
            picker = undefined;
            return;
         case 'model':
            picker = undefined;
            // omo restores the model's own thinking level on a switch, so a level picked alongside goes back on after.
            if (rpc) switchModel(transcript, rpc, outcome.model, outcome.level).finally(schedule);
            return;
         case 'thinking':
            if (rpc) switchThinking(transcript, rpc, outcome.level).finally(schedule);
            return;
         case 'command': {
            const token = picker?.kind === 'command' ? picker.token : commandToken(draft.text, draft.cursor);
            picker = undefined;
            remember(COMPOSER_ID, draft);
            Object.assign(draft, token ? completeCommand(draft.text, token, outcome.name) : { text: `/${outcome.name} `, cursor: outcome.name.length + 2 });
            // A picked folder keeps the list open one level down; anything else is done.
            const folder = token && token.kind !== 'command' && outcome.name.endsWith('/');
            commandPickerDismissed = !folder;
            if (folder && token.kind === 'path') completePath();
            else if (folder) syncCommandPicker().catch(report('Listing files'));
            return;
         }
         case 'run':
            send(outcome.text, false, outcome.asTyped);
            return;
         case 'session':
            picker = undefined;
            if (outcome.path !== sessionFile) replaceSession(omo => omo.switchSession(outcome.path)).catch(report('Opening the session'));
            return;
         case 'list':
            picker = undefined;
            chooseListRow(outcome.purpose, outcome.id).catch(report(`Running /${outcome.purpose}`));
            return;
         case 'none':
            return;
      }
   };

   const putInComposer = (text: string): void => {
      remember(COMPOSER_ID, draft);
      draft.text = text;
      draft.cursor = text.length;
   };

   const chooseListRow = async (purpose: 'fork' | 'tree' | 'trust' | 'agents', id: string): Promise<void> => {
      if (!rpc) return;
      if (purpose === 'agents') showFleetItem(id);
      else if (purpose === 'fork') {
         let text = '';
         const forked = await replaceSession(async omo => {
            const result = (await omo.fork(id)) as { text?: string; cancelled?: boolean } | null;
            if (!result?.cancelled) text = result?.text ?? '';
            return result;
         });
         if (text) putInComposer(text);
         if (forked) notice(transcript, 'Forked into a new session; the prompt you forked from is in the composer.');
      } else if (purpose === 'tree') {
         const result = (await rpc.navigateTree(id)) as { outcome?: string; editorText?: string } | null;
         if (result?.outcome === 'cancelled') notice(transcript, 'An extension kept the session where it was.', 'warning');
         else {
            await loadSession(rpc, true);
            if (result?.editorText) putInComposer(result.editorText);
         }
      } else {
         const result = await rpc.setProjectTrust(id);
         notice(transcript, trustItems(result).summary);
      }
      schedule();
   };

   /** omo's TUI builtins that its rpc mode refuses; each runs here through its rpc equivalent. */
   const runLocal = async (command: LocalCommand): Promise<void> => {
      if (!rpc) return;
      const omo = rpc;
      switch (command.name) {
         case 'compact':
            // omo reports the outcome itself through compaction_start/compaction_end notices, failures included.
            await omo.compact(command.arg || undefined).catch(() => undefined);
            return;
         case 'rename':
            if (!command.arg) return void notice(transcript, 'Give the new name: /rename <name>', 'warning');
            await omo.setSessionName(command.arg);
            transcript.title = command.arg;
            return void notice(transcript, `Renamed the session to "${command.arg}".`);
         case 'thinking':
            if (!command.arg) return void (await openModelPicker());
            await omo.setThinkingLevel(command.arg);
            transcript.thinking = command.arg;
            return void notice(transcript, `Thinking level: ${command.arg}`);
         case 'copy': {
            const text = ((await omo.getLastAssistantText()) as { text?: string | null } | null)?.text;
            if (!text) return void notice(transcript, 'There is no answer to copy yet.', 'warning');
            process.stdout.write(`\x1b]52;c;${Buffer.from(text).toString('base64')}\x07`);
            return void notice(transcript, `Copied the last answer (${text.length} characters). If nothing was copied, allow "Programs copy to the clipboard" in Tern's settings.`);
         }
         case 'session': {
            const stats = await omo.getSessionStats();
            applySessionStats(transcript, stats);
            return void notice(transcript, sessionSummary(stats, transcript.title));
         }
         case 'fork': {
            picker = listPicker('fork', forkItems(await omo.getForkMessages()));
            return;
         }
         case 'tree': {
            const tree = treeItems(await omo.getTree());
            picker = listPicker('tree', tree.items, tree.leaf, tree.leaf);
            return;
         }
         case 'clone':
            return void (await replaceSession(o => o.clone()));
         case 'export': {
            const result = (await omo.exportHtml(command.arg || undefined)) as { path?: string } | null;
            return void notice(transcript, `Exported the session to ${result?.path ? resolve(process.cwd(), result.path) : 'HTML'}.`);
         }
         case 'trust': {
            const trust = trustItems(await omo.getProjectTrust());
            if (trust.locked) return void notice(transcript, `${trust.summary}\nThe trust decision was fixed when omo started, so it cannot be changed here.`, 'warning');
            notice(transcript, trust.summary);
            picker = listPicker('trust', trust.items, trust.current, trust.current);
            return;
         }
         case 'hotkeys':
            return openHotkeys();
         case 'agents':
            // The tray takes the keyboard when it has cards to show; otherwise (no tray, or nothing in it) the list.
            if (features.has('tray') && fleetItems(transcript, tray.dismissed).length) tray.focus++;
            else openAgents();
            return;
         case 'tui-only':
            return void notice(transcript, `/${command.command} works only in omo's own terminal screen. Run \`command omo\` in a terminal for it.`, 'warning');
      }
   };

   /** `!command` runs in omo's shell, its output joining the model's context on the next prompt; `!!` keeps it out. */
   const runShell = (command: string, hidden: boolean): void => {
      if (!rpc) return;
      const block = shellBlock(command, hidden, Date.now());
      transcript.blocks.push(block);
      rpc.bash(command, hidden, block.shellId)
         .then(result => finishShell(block, result, Date.now()))
         .catch(error => {
            block.status = 'error';
            block.output += `${block.output ? '\n' : ''}${(error as Error).message}`;
         })
         .finally(schedule);
   };

   const shellRunning = (): boolean => transcript.blocks.some(block => block.kind === 'tool' && block.shell !== undefined && block.status === 'running');

   /** `later` queues a follow-up while a turn runs; otherwise a message sent during a turn steers it. */
   const startQueuedEdit = (id: string): void => {
      const input = transcript.queue.find(queued => queued.id === id);
      if (!input) return;
      editingQueued = { id, mode: input.mode, aside: editingQueued?.aside ?? draft.text };
      remember(COMPOSER_ID, draft);
      draft.text = input.text;
      draft.cursor = input.text.length;
   };

   /** Leaves editing a queued message: the draft it set aside comes back and the queued text stays as it was. */
   const cancelQueuedEdit = (): void => {
      if (!editingQueued) return;
      draft.text = editingQueued.aside;
      draft.cursor = draft.text.length;
      editingQueued = undefined;
   };

   /** Replaces the queued text in place; one already handed to omo is sent again, in its own mode. */
   const saveQueuedEdit = async (editing: { id: string; mode: 'steer' | 'followUp'; aside: string }, text: string): Promise<void> => {
      editingQueued = undefined;
      draft.text = editing.aside;
      draft.cursor = editing.aside.length;
      if (!rpc || !text) return;
      const result = (await rpc.editQueued(editing.id, text)) as { status?: string } | null;
      if (result?.status !== 'edited') {
         notice(transcript, 'omo had already taken that message, so the edited text went as a new one.', 'warning');
         deliver(text, transcript.working ? editing.mode : 'now', []);
      }
      schedule();
   };

   /** `asTyped` sends a bare `/command` as is, without first offering the arguments its extension lists. */
   const send = (text: string, later = false, asTyped = false): boolean => {
      const trimmed = text.trim();
      if (exited || trimmed === '/exit' || trimmed === '/quit') return false;
      const images = draft.images.map(image => ({ type: 'image' as const, ...image }));
      if (editingQueued && !trimmed) {
         cancelQueuedEdit();
         return true;
      }
      if ((!trimmed && !images.length) || !rpc) return true;
      if (trimmed) history.push(trimmed);
      draft.text = '';
      draft.cursor = 0;
      draft.images = [];
      undo.delete(COMPOSER_ID);
      picker = undefined;
      if (editingQueued) {
         saveQueuedEdit(editingQueued, trimmed).catch(report('Editing the queued message'));
         return true;
      }
      if (trimmed === '/model') {
         openModelPicker().catch(report('Listing models'));
         return true;
      }
      if (trimmed === '/sessions' || trimmed === '/resume') {
         openSessionPicker().catch(report('Listing sessions'));
         return true;
      }
      if (trimmed === '/new') {
         replaceSession(omo => omo.newSession()).catch(report('Starting a new session'));
         return true;
      }
      const local = parseLocal(trimmed, TUI_ONLY_COMMANDS);
      if (local) {
         runLocal(local)
            .catch(report(`Running /${local.name === 'tui-only' ? local.command : local.name}`))
            .finally(schedule);
         return true;
      }
      const shell = /^(!!?)\s*([\s\S]+)$/.exec(trimmed);
      if (shell) {
         runShell(shell[2] ?? '', shell[1] === '!!');
         return true;
      }
      const delivery = !transcript.working ? 'now' : later ? 'followUp' : 'steer';
      const bare = images.length || asTyped ? undefined : /^\/(\S+)$/.exec(trimmed)?.[1];
      if (bare) {
         offerArguments(bare)
            .then(offered => offered || deliver(trimmed, delivery, images))
            .catch(report(`Listing the arguments of /${bare}`));
         return true;
      }
      deliver(trimmed, delivery, images);
      return true;
   };

   /** Opens the argument list an installed extension offers for a bare `/command`; false when it offers none. */
   const offerArguments = async (name: string): Promise<boolean> => {
      if (!rpc) return false;
      commands ??= await rpc.getCommands();
      const command = extensionCommand(commands, name);
      const items = command ? await argumentChoices(command) : [];
      if (!items.length) return false;
      picker = choicePicker(name, command?.description ?? `/${name}`, items);
      schedule();
      return true;
   };

   const openInPlainOmo = (name: string, text: string): void => {
      const pane = process.env.TERN_PANE;
      if (!pane) {
         notice(transcript, `/${name} showed nothing here. It may need omo's terminal screen, which omo-tsp cannot draw; run it with an argument, or in the plain \`omo\` TUI.`, 'warning');
         return;
      }
      Bun.spawn([process.env.TERN_EXE ?? 'tern', 'split', pane, 'down', '--cwd', process.cwd(), '--', command, text], { stdout: 'ignore', stderr: 'ignore' });
      notice(
         transcript,
         `/${name} draws its own terminal screen, which omo-tsp cannot show, so it opened in plain omo in the split below. That is a separate session: what the command saves (settings, files) applies here too; the conversation does not.`,
         'warning'
      );
   };

   const deliver = (trimmed: string, delivery: Parameters<OmoRpc['prompt']>[1], images: Parameters<OmoRpc['prompt']>[2]): void => {
      if (!rpc) return;
      const named = !transcript.title && !pendingTitle ? autoTitle(trimmed) : undefined;
      if (named) pendingTitle = named;
      rpc.prompt(trimmed, delivery, images)
         .then(() => {
            // An extension command that showed nothing most likely opened a terminal-only screen (`ctx.ui.custom()`),
            // which omo's rpc mode cannot draw: open it in plain omo beside this block instead of leaving silence.
            if (commandShown && !commandShown.answered) openInPlainOmo(commandShown.name, trimmed);
            commandShown = undefined;
            schedule();
         })
         .catch(error => {
            // A prompt omo never took names nothing; the next one does.
            if (named && pendingTitle === named) pendingTitle = undefined;
            report('Sending the prompt')(error);
         });
   };

   /** Takes every queued message back into the composer, ahead of what is already there, as omo's TUI does. */
   const restoreQueue = async (): Promise<void> => {
      if (!rpc || !transcript.queue.length) return;
      const texts = await rpc.clearQueue();
      transcript.queue = [];
      if (!texts.length) return;
      remember(COMPOSER_ID, draft);
      draft.text = [...texts, draft.text].filter(Boolean).join('\n');
      draft.cursor = draft.text.length;
      schedule();
   };

   const interrupt = (): void => {
      if (shellRunning()) rpc?.abortBash().catch(report('Stopping the shell command'));
      if (!transcript.working) return;
      transcript.aborting = true;
      restoreQueue()
         .catch(report('Restoring queued messages'))
         .finally(() => rpc?.abort().catch(report('Interrupting')));
   };

   /** Applies one key; false when the session should end. */
   const onKey = (key: Key): boolean => {
      const dialog = transcript.dialogs[0];
      if (dialog) {
         dialogKey(dialog, key);
         return true;
      }
      if (picker) {
         const outcome = pickerKey(picker, key);
         if (outcome !== 'unhandled') {
            pickerOutcome(outcome);
            return true;
         }
      }
      if (key.ctrl && key.name === 'c') {
         if (transcript.working || shellRunning()) interrupt();
         else if (draft.text) Object.assign(draft, { text: '', cursor: 0 });
         else return false;
      } else if (key.ctrl && key.name === 'd') {
         if (!draft.text) return false;
      } else if (key.ctrl && key.name === 'l') {
         openModelPicker().catch(report('Listing models'));
      } else if (key.name === 'escape') {
         if (tray.tape) tray.tape = false;
         else if (editingQueued) cancelQueuedEdit();
         else if (transcript.working || shellRunning()) interrupt();
      } else if (key.name === 'enter' && !key.shift && !key.alt) {
         return send(draft.text);
      } else if (key.name === 'enter' && key.alt && transcript.working) {
         return send(draft.text, true);
      } else if (key.name === 'up' && key.alt && transcript.queue.length) {
         restoreQueue().catch(report('Restoring queued messages'));
      } else if (key.name === 'tab' && key.shift && !picker) {
         cycleThinking().catch(report('Changing the thinking level')).finally(schedule);
      } else if (key.name === 'tab' && !key.shift && !picker) {
         completePath();
         return true;
      } else if (key.ctrl && key.name === 'p') {
         cycleModel().catch(report('Switching the model')).finally(schedule);
      } else if (key.ctrl && key.name === 'g') {
         editExternally().catch(report('Editing the draft'));
      } else if (key.name === 'up' && !draft.text && history.length) {
         draft.text = history.at(-1) ?? '';
         draft.cursor = draft.text.length;
      } else if (key.text === '?' && !draft.text && !picker) {
         openHotkeys();
      } else {
         edit(COMPOSER_ID, draft, key);
      }
      syncCommandPicker().catch(report('Listing commands'));
      return true;
   };

   /** The agents hub: every subagent and job as a list; choosing one shows its transcript row or its closer look. */
   const openAgents = (): void => {
      picker = listPicker(
         'agents',
         fleetItems(transcript, new Set()).map(item => ({ id: item.ref, label: `${item.name} · ${item.doing}`, detail: `${item.status} · ${item.ref}` }))
      );
   };

   /** Shows a fleet item: a subagent's transcript row, else (a job) its closer look in the tray. */
   const showFleetItem = (ref: string): void => {
      const item = fleetItems(transcript, new Set()).find(i => i.ref === ref);
      if (item?.blockId) surface.reveal(`main.${item.blockId}`, 'start');
      else if (item && features.has('tray')) {
         tray.peek = ref;
         tray.focus++;
      }
   };

   /** Stops a running item: a subagent through `/task-kill`, an eval cell by id. omo cannot stop one background shell alone. */
   const stopFleetItem = (ref: string): void => {
      const item = fleetItems(transcript, new Set()).find(i => i.ref === ref);
      if (item?.status !== 'running') return;
      if (item.item === 'agent') rpc?.killTask(ref, transcript.working).catch(report('Stopping the subagent'));
      else if (item.job === 'eval') rpc?.stopEvalCell(ref).catch(report('Stopping the eval cell'));
      else notice(transcript, `omo has no command to stop one background shell (${ref}) from here; /stop all stops every background job, or ask omo to kill it.`, 'warning');
   };

   const trayAction = (act: string, value: unknown): void =>
      applyTrayAction({ tray, transcript, show: showFleetItem, stop: stopFleetItem, openAgents }, act, value);

   /** Tern rejected something omo-tsp sent: shown once per distinct message, so a rejected op is not invisible. */
   const rejected = (message: string): void => {
      if (rejections.has(message)) return;
      rejections.add(message);
      notice(transcript, `Tern rejected an update: ${message}`, 'warning');
   };

   /** Tern dropped the surface (a cleared pane, a lost node budget): open it again with the whole view. */
   const reopen = (): void => {
      if (reopened >= REOPEN_LIMIT) return;
      reopened++;
      surface = session.open({ ...surfaceOptions, adopt: reopened === 1 });
      focused = undefined;
      settled.clear();
   };

   /** Applies one event; false when the session should end. */
   const onEvent = (event: TspEvent): boolean => {
      if (event.ev === 'error') {
         rejected(event.msg);
         return true;
      }
      if (event.ev === 'gone') {
         if (event.ids.includes(surface.id)) reopen();
         return true;
      }
      if (event.ev === 'focus') {
         // A click in a field without the caret asks for it; only the field the view focuses may take it.
         if (fieldOf(event.id) && event.id !== focused) surface.focus((focused = event.id));
         return true;
      }
      if (event.ev === 'unknown' && event.raw.ev === 'features' && Array.isArray(event.raw.features)) {
         features = new Set(event.raw.features.filter((name): name is string => typeof name === 'string'));
         if (!features.has('tray')) tray.tape = false;
         return true;
      }
      if (event.ev === 'action' && (event.id === TRAY_ID || event.id === TAPE_ID)) {
         trayAction(event.act ?? '', event.value);
         return true;
      }
      if (event.ev === 'action' && event.act?.startsWith('tray.')) {
         trayAction(event.act, event.value);
         return true;
      }
      if (event.ev === 'edit') {
         const field = fieldOf(event.id);
         if (!field || event.len !== field.text.length) return true;
         // `?` typed into an empty composer opens the shortcut list instead, as in omo's TUI.
         if (field === draft && !draft.text && event.text === '?' && !picker) {
            openHotkeys();
            return true;
         }
         const shift = event.text ? startText(field) : 0;
         remember(event.id, field);
         field.text = field.text.slice(0, event.from + shift) + event.text + field.text.slice(event.to + shift);
         field.cursor = event.cursor + shift;
         if (field === draft) syncCommandPicker().catch(report('Listing commands'));
         return true;
      }
      if (event.ev === 'undo') {
         const field = fieldOf(event.id);
         const previous = undo.get(event.id)?.pop();
         if (field && previous) Object.assign(field, previous);
         return true;
      }
      if (event.ev === 'send') return event.id === COMPOSER_ID ? send(event.text) : true;
      if (event.ev === 'action' && event.act === MODEL_CHIP_ACTION) {
         openModelPicker().catch(report('Listing models'));
         return true;
      }
      if (event.ev === 'action' && event.act === SUBMIT_ACTION) return send(draft.text);
      if (event.ev === 'action' && event.act === 'remove' && event.id.startsWith(ATTACHMENT_PREFIX)) {
         draft.images.splice(Number(event.id.slice(ATTACHMENT_PREFIX.length)), 1);
         return true;
      }
      if (event.ev === 'action' && event.act === INTERRUPT_ACTION) {
         interrupt();
         return true;
      }
      if (event.ev === 'action' && event.act?.startsWith(EDIT_QUEUED_ACTION_PREFIX)) {
         startQueuedEdit(event.act.slice(EDIT_QUEUED_ACTION_PREFIX.length));
         return true;
      }
      if (event.ev === 'action' && event.act?.startsWith(DEQUEUE_ACTION_PREFIX)) {
         rpc?.dequeue(event.act.slice(DEQUEUE_ACTION_PREFIX.length)).catch(report('Removing the queued message'));
         return true;
      }
      if (event.ev === 'action' && event.act?.startsWith('widget:')) {
         return send(widgetCommand(event.act, event.value));
      }
      if (picker && 'id' in event && event.id === PICKER_ID) {
         pickerOutcome(pickerEvent(picker, event as { ev: string; act?: string; item?: string; value?: unknown }));
         return true;
      }
      const dialog = transcript.dialogs[0];
      if (dialog?.method === 'select' && event.ev === 'change' && event.id === DIALOG_ID) {
         const at = dialog.options.indexOf(String(event.value));
         if (at >= 0) {
            dialog.selected = at;
            answerSelect(dialog);
         }
      } else if (dialog?.method === 'question' && dialog.stage !== 'comment' && 'id' in event && event.id === DIALOG_ID) {
         const at = (item: unknown): number => dialog.questions.findIndex(q => q.id === item);
         if (event.ev === 'change' && event.item) setPicked(dialog, event.item, event.value);
         else if (event.ev === 'select') setQuestionStep(dialog, at(event.item));
         else if (event.ev === 'action' && event.act === 'submit') finishQuestions(dialog);
         else if (event.ev === 'action' && (event.act === 'next' || event.act === 'skip')) setQuestionStep(dialog, at(event.raw.item) + 1);
         else if (event.ev === 'action' && event.act === 'back') setQuestionStep(dialog, at(event.raw.item) - 1);
      } else if (dialog?.method === 'confirm' && event.ev === 'action' && (event.act === 'yes' || event.act === 'no')) {
         answer(dialog, { id: dialog.id, confirmed: event.act === 'yes' });
      } else if (dialog?.method === 'unsupported' && event.ev === 'action' && event.act === DISMISS_ACTION) {
         answer(dialog, { id: dialog.id, cancelled: true });
      }
      return true;
   };

   for await (const input of session) {
      if (!(input.type === 'key' ? onKey(input.key) : onEvent(input.event))) {
         // Only a quit the user asked for ends resuming; a closing terminal keeps the record for its restart.
         if (reportedSession) reportResume('clear');
         break;
      }
      schedule();
   }

   clearTimeout(timer);
   stats.cancel();
   clearInterval(taskLogTimer);
   process.stdout.write(DISABLE_PASTE_EVENTS + CLEAR_STATUS);
   rpc?.dispose();
   await session.close();
   process.exit(0);
}
