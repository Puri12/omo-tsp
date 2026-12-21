import { node, type Key, type Node } from '@stencil-hq/tern';
import { editDraft } from './draft.ts';
import type { SessionSummary } from './sessions.ts';
import type { ModelRef } from './transcript.ts';

export interface PickItem {
   id: string;
   label: string;
   detail?: string;
   provider?: string;
}

export interface ModelPicker {
   kind: 'model';
   items: PickItem[];
   query: string;
   cursor: number;
   selected?: string;
   current?: string;
   /** The thinking levels of the selected model: its own `supportedThinkingLevels`, else `fallback`. */
   levels: string[];
   /** Each model's `supportedThinkingLevels`, by row id, for the models that report them. */
   levelsOf: Record<string, string[]>;
   /** The current model's levels (`get_available_thinking_levels`), for a model row that reports none. */
   fallback: string[];
   thinking?: string;
   /** The current model's thinking level when the picker opened. */
   currentThinking?: string;
   /** The person moved the thinking slider, so the level goes with the model they pick. */
   levelPicked: boolean;
}

export interface CommandPicker {
   kind: 'command';
   items: PickItem[];
   query: string;
   selected?: string;
   token: CommandToken;
}

/**
 * The word being completed at the cursor: a `/command`, an `@file` mention, or a path completed with Tab.
 * `inline` when text comes before it in the draft.
 */
export interface CommandToken {
   kind: 'command' | 'file' | 'path';
   query: string;
   start: number;
   end: number;
   inline: boolean;
}

export interface ChoicePicker {
   kind: 'choice';
   command: string;
   title: string;
   items: PickItem[];
   query: string;
   cursor: number;
   selected?: string;
}

/** A list omo-tsp opens for one of omo's TUI commands; `purpose` says what choosing a row does. */
export interface SessionPicker {
   kind: 'session';
   purpose: ListPurpose;
   items: PickItem[];
   query: string;
   cursor: number;
   selected?: string;
   current?: string;
}

export type ListPurpose = 'session' | 'fork' | 'tree' | 'trust' | 'hotkeys' | 'agents';

const LIST_LOOK: Readonly<Record<ListPurpose, { title: string; noun: string; action: string; empty: string }>> = {
   session: { title: 'Sessions', noun: 'sessions', action: 'Open', empty: 'No saved sessions in this folder' },
   fork: { title: 'Fork from a prompt', noun: 'prompts', action: 'Fork', empty: 'No prompt to fork from yet' },
   tree: { title: 'Session tree', noun: 'entries', action: 'Go here', empty: 'The session is empty' },
   trust: { title: 'Project trust', noun: 'choices', action: 'Save', empty: 'Nothing to decide' },
   hotkeys: { title: 'Keyboard shortcuts', noun: 'shortcuts', action: 'Close', empty: 'No shortcuts' },
   agents: { title: 'Subagents and jobs', noun: 'items', action: 'Show', empty: 'No subagent or background job in this session' },
};

export type Picker = ModelPicker | CommandPicker | ChoicePicker | SessionPicker;

/**
 * omo's TUI builtins that its rpc mode refuses as `interactive_only`; omo-tsp runs them itself through rpc
 * (`/exit` and `/quit` end omo-tsp). `/name` is an alias of `/rename`, `/resume` of `/sessions`, `/help` of `/hotkeys`.
 */
export const LOCAL_COMMANDS: readonly PickItem[] = [
   { id: 'sessions', label: '/sessions', detail: 'Open a saved session from this folder' },
   { id: 'resume', label: '/resume', detail: 'Open a saved session from this folder (alias of /sessions)' },
   { id: 'new', label: '/new', detail: 'Start a new session' },
   { id: 'compact', label: '/compact', detail: 'Compact the context now, optionally with instructions' },
   { id: 'rename', label: '/rename', detail: 'Rename this session' },
   { id: 'thinking', label: '/thinking', detail: 'Set the thinking level' },
   { id: 'copy', label: '/copy', detail: 'Copy the last answer' },
   { id: 'session', label: '/session', detail: 'Show the session file, id, messages, tokens and cost' },
   { id: 'fork', label: '/fork', detail: 'Start a new session from an earlier prompt' },
   { id: 'tree', label: '/tree', detail: 'Jump to any point of this session' },
   { id: 'clone', label: '/clone', detail: 'Copy this branch into a new session' },
   { id: 'export', label: '/export', detail: 'Export this session to HTML' },
   { id: 'trust', label: '/trust', detail: 'Save the project trust decision' },
   { id: 'hotkeys', label: '/hotkeys', detail: 'Show the keyboard shortcuts' },
   { id: 'agents', label: '/agents', detail: 'Subagents and background jobs: the tray, else a list' },
   { id: 'exit', label: '/exit', detail: 'Quit omo-tsp' },
   { id: 'quit', label: '/quit', detail: 'Quit omo-tsp (alias of /exit)' },
];

/** omo's TUI commands with no rpc equivalent: omo-tsp says where to run them instead of failing the prompt. */
export const TUI_ONLY_COMMANDS: readonly string[] = [
   'login', 'logout', 'settings', 'scoped-models', 'reload', 'changelog', 'import', 'share', 'keybindings',
];

/** The choice row that runs the command with no argument, as typed. */
export const NO_ARGUMENT = 'omo-tsp:no-argument';

/**
 * The arguments an extension offers for a bare `/command`: its own argument picker is a terminal screen
 * (`ctx.ui.custom()`) that omo's rpc mode cannot draw, so the choice runs `/command <choice>` instead.
 */
export function choicePicker(command: string, title: string, items: readonly PickItem[]): ChoicePicker {
   const rows = [...items, { id: NO_ARGUMENT, label: `/${command}`, detail: 'Run without an argument' }];
   return { kind: 'choice', command, title, items: rows, query: '', cursor: 0, selected: rows[0]?.id };
}

export type PickerOutcome =
   | { type: 'none' }
   | { type: 'close' }
   | { type: 'model'; model: ModelRef; level?: string }
   | { type: 'thinking'; level: string }
   | { type: 'command'; name: string }
   | { type: 'run'; text: string; asTyped?: boolean }
   | { type: 'session'; path: string }
   | { type: 'list'; purpose: Exclude<ListPurpose, 'session' | 'hotkeys'>; id: string };

export const PICKER_ID = 'layer.picker';
const CHOOSE_ACTION = 'choose';
const MAX_SHOWN = 200;

export const modelKey = (model: ModelRef): string => `${model.provider}/${model.id}`;

/**
 * Rows matching every typed word in their label or detail, ranked: a name starting with the first word, then a
 * word of the name starting with it, then the name containing it, then a match in the detail only.
 */
export function shown(picker: Picker): PickItem[] {
   const words = picker.query.toLowerCase().split(/\s+/).filter(Boolean);
   const matches = picker.items.filter(item => words.every(word => `${item.label} ${item.detail ?? ''}`.toLowerCase().includes(word)));
   const first = words[0];
   if (!first) return matches.slice(0, MAX_SHOWN);
   const rank = (item: PickItem): number => {
      const name = item.label.toLowerCase().replace(/^[/$](skill:)?/, '');
      if (name.startsWith(first)) return 0;
      if (name.split(/[-:_./]/).some(part => part.startsWith(first))) return 1;
      return name.includes(first) ? 2 : 3;
   };
   // Among equally good files the shorter path wins: `@pick` offers src/picker.ts before test/picker.test.ts.
   const byLength = picker.kind === 'command' && picker.token.kind !== 'command';
   return matches
      .map((item, at) => ({ item, at, rank: rank(item) }))
      .sort((a, b) => a.rank - b.rank || (byLength ? a.item.label.length - b.item.label.length : 0) || a.at - b.at)
      .map(row => row.item)
      .slice(0, MAX_SHOWN);
}

function reselect(picker: Picker): void {
   const rows = shown(picker);
   if (!rows.some(row => row.id === picker.selected)) picker.selected = rows[0]?.id;
   if (picker.kind === 'model') syncLevels(picker);
}

export function modelPicker(models: unknown, current: ModelRef | undefined, levels: string[], thinking: string | undefined): ModelPicker {
   const list = Array.isArray((models as { models?: unknown } | null)?.models) ? ((models as { models: unknown[] }).models) : [];
   const levelsOf: Record<string, string[]> = {};
   const items = list.flatMap(raw => {
      const model = raw as { id?: unknown; provider?: unknown; name?: unknown; supportedThinkingLevels?: unknown };
      if (typeof model.id !== 'string' || typeof model.provider !== 'string') return [];
      const id = `${model.provider}/${model.id}`;
      if (Array.isArray(model.supportedThinkingLevels)) levelsOf[id] = model.supportedThinkingLevels.filter((level): level is string => typeof level === 'string');
      return [{ id, label: typeof model.name === 'string' ? model.name : model.id, detail: model.id, provider: model.provider }];
   });
   const currentKey = current ? modelKey(current) : undefined;
   const picker: ModelPicker = {
      kind: 'model',
      items,
      query: '',
      cursor: 0,
      selected: currentKey ?? items[0]?.id,
      current: currentKey,
      levels,
      levelsOf,
      fallback: levels,
      thinking,
      currentThinking: thinking,
      levelPicked: false,
   };
   syncLevels(picker);
   return picker;
}

/** omo's thinking levels from least to most, to clamp a level a model does not support to the nearest one below. */
const LEVEL_ORDER = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

/**
 * Shows the selected model's thinking levels. The current model keeps its own level until the slider moves; a level
 * the selected model does not support falls to the highest one it has below it, else its first.
 */
export function syncLevels(picker: ModelPicker): void {
   const selected = picker.selected ?? '';
   picker.levels = picker.levelsOf[selected] ?? picker.fallback;
   if (selected === picker.current && !picker.levelPicked && picker.currentThinking !== undefined) picker.thinking = picker.currentThinking;
   if (!picker.levels.length || picker.thinking === undefined || picker.levels.includes(picker.thinking)) return;
   const wanted = LEVEL_ORDER.indexOf(picker.thinking);
   const below = picker.levels.filter(level => LEVEL_ORDER.indexOf(level) >= 0 && LEVEL_ORDER.indexOf(level) <= wanted);
   picker.thinking = below.at(-1) ?? picker.levels[0];
}

/**
 * The command picker for a `/word` token. At the start of the draft it offers every command; later in a sentence
 * only skills, because omo expands a command only at the start of a prompt and a skill mid-sentence only as
 * `$skill:name`.
 */
export function commandPicker(commands: unknown, token: CommandToken): CommandPicker {
   const list = Array.isArray((commands as { commands?: unknown } | null)?.commands) ? ((commands as { commands: unknown[] }).commands) : [];
   const items = list.flatMap(raw => {
      const command = raw as { name?: unknown; description?: unknown; source?: unknown };
      if (typeof command.name !== 'string') return [];
      const name = command.source === 'skill' && !command.name.startsWith('skill:') ? `skill:${command.name}` : command.name;
      if (token.inline && !name.startsWith('skill:')) return [];
      return [{ id: name, label: token.inline ? `$${name}` : `/${name}`, detail: typeof command.description === 'string' ? command.description : undefined }];
   });
   const picker: CommandPicker = { kind: 'command', items: token.inline ? items : [...LOCAL_COMMANDS, ...items], query: token.query, token };
   reselect(picker);
   return picker;
}

/** The picker for an `@file` mention or a Tab-completed path, offering `entries` (folders end in `/`). */
export function pathPicker(entries: readonly string[], token: CommandToken): CommandPicker {
   const picker: CommandPicker = { kind: 'command', items: entries.map(entry => ({ id: entry, label: entry })), query: token.query, token };
   reselect(picker);
   return picker;
}

const SIGIL: Readonly<Record<CommandToken['kind'], string>> = { command: '/', file: '@', path: '' };

/**
 * What choosing `name` in the picker turns the draft into: the token replaced, the rest kept. A folder keeps the
 * cursor right after its `/` so the next level can be picked at once.
 */
export function completeCommand(text: string, token: CommandToken, name: string): { text: string; cursor: number } {
   const sigil = token.kind === 'command' && token.inline ? '$' : SIGIL[token.kind];
   const inserted = `${sigil}${name}${token.kind !== 'command' && name.endsWith('/') ? '' : ' '}`;
   const rest = text.slice(token.end).replace(/^\s+/, '');
   return { text: `${text.slice(0, token.start)}${inserted}${rest}`, cursor: token.start + inserted.length };
}

const pad = (n: number): string => String(n).padStart(2, '0');
const localTime = (ms: number): string => {
   const d = new Date(ms);
   return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** Sessions with neither a prompt nor a name hold nothing to resume, so only the current one of them is listed. */
export function sessionPicker(sessions: readonly SessionSummary[], current: string | undefined): SessionPicker {
   const resumable = sessions.filter(session => session.firstPrompt || session.name || session.path === current);
   const items = resumable.map(session => ({
      id: session.path,
      label: (session.name ?? session.firstPrompt?.split('\n')[0] ?? 'New session').slice(0, 120),
      detail: localTime(session.modified ?? session.at),
   }));
   return listPicker('session', items, current ?? items[0]?.id, current);
}

export function listPicker(purpose: ListPurpose, items: PickItem[], selected?: string, current?: string): SessionPicker {
   return { kind: 'session', purpose, items, query: '', cursor: 0, selected: selected ?? items[0]?.id, current };
}

/**
 * The picker follows the cursor: it shows while the word ending at the cursor is a `/word` or an `@path`. With
 * `path`, the word is any path-like word (it has a `/` or starts with `.` or `~`), which Tab completes.
 */
export function commandToken(text: string, cursor: number, path = false): CommandToken | undefined {
   if (cursor < text.length && !/\s/.test(text[cursor] ?? '')) return undefined;
   const before = text.slice(0, cursor);
   const match = path ? /(^|\s)()(\S+)$/.exec(before) : /(^|\s)([/@])(\S*)$/.exec(before);
   if (!match) return undefined;
   const word = match[3] ?? '';
   if (path && !/\/|^[.~]/.test(word)) return undefined;
   const start = match.index + (match[1] ?? '').length;
   const kind = path ? 'path' : match[2] === '@' ? 'file' : 'command';
   return { kind, query: word, start, end: cursor, inline: text.slice(0, start).trim() !== '' };
}

export function setCommandToken(picker: CommandPicker, token: CommandToken): void {
   picker.token = token;
   picker.query = token.query;
   reselect(picker);
}

function move(picker: Picker, by: number): void {
   const rows = shown(picker);
   const at = rows.findIndex(row => row.id === picker.selected);
   picker.selected = rows[Math.max(0, Math.min(rows.length - 1, at + by))]?.id;
   if (picker.kind === 'model') syncLevels(picker);
}

/** A level picked on the current model applies at once; on another model it waits to go with that model. */
function pickLevel(picker: ModelPicker, level: string): PickerOutcome {
   if (!picker.levels.includes(level)) return { type: 'none' };
   picker.thinking = level;
   picker.levelPicked = true;
   return picker.selected === picker.current ? { type: 'thinking', level } : { type: 'none' };
}

function shiftThinking(picker: ModelPicker, by: number): PickerOutcome {
   const at = picker.levels.indexOf(picker.thinking ?? '');
   const level = picker.levels[Math.max(0, Math.min(picker.levels.length - 1, (at < 0 ? 0 : at) + by))];
   if (!level || level === picker.thinking) return { type: 'none' };
   return pickLevel(picker, level);
}

function chosenChoice(picker: ChoicePicker): PickerOutcome {
   if (!picker.selected) return { type: 'none' };
   if (picker.selected === NO_ARGUMENT) return { type: 'run', text: `/${picker.command}`, asTyped: true };
   return { type: 'run', text: `/${picker.command} ${picker.selected}` };
}

function chosenModel(picker: ModelPicker): PickerOutcome {
   const item = picker.items.find(row => row.id === picker.selected);
   if (!item?.provider || !item.detail) return { type: 'none' };
   const model = { provider: item.provider, id: item.detail, name: item.label };
   // omo restores a model's own level on a switch, so only a level the person picked, and the model supports, goes along.
   const level = picker.levelPicked && picker.thinking && picker.levels.includes(picker.thinking) ? picker.thinking : undefined;
   return level ? { type: 'model', model, level } : { type: 'model', model };
}

function chosen(picker: Exclude<Picker, CommandPicker>): PickerOutcome {
   switch (picker.kind) {
      case 'model':
         return chosenModel(picker);
      case 'choice':
         return chosenChoice(picker);
      case 'session':
         if (picker.purpose === 'hotkeys') return { type: 'close' };
         if (!picker.selected) return { type: 'none' };
         return picker.purpose === 'session' ? { type: 'session', path: picker.selected } : { type: 'list', purpose: picker.purpose, id: picker.selected };
   }
}

/** Applies a key to an open picker; `unhandled` hands it to the composer, which owns the command picker's typing. */
export function pickerKey(picker: Picker, key: Key): PickerOutcome | 'unhandled' {
   if (key.name === 'escape') return { type: 'close' };
   if (key.name === 'up' || key.name === 'down') {
      move(picker, key.name === 'up' ? -1 : 1);
      return { type: 'none' };
   }
   if (picker.kind === 'command') {
      if (key.name === 'enter' && !key.shift && !key.alt) {
         // Nothing matched the word (a command omo-tsp handles itself, an alias, or a typo): let the composer send it.
         if (!picker.selected) return 'unhandled';
         return { type: 'command', name: picker.selected };
      }
      if (key.name === 'tab') return picker.selected ? { type: 'command', name: picker.selected } : { type: 'close' };
      return 'unhandled';
   }
   if (key.name === 'enter') return chosen(picker);
   if (picker.kind === 'model' && key.name === 'left' && key.alt) return shiftThinking(picker, -1);
   if (picker.kind === 'model' && key.name === 'right' && key.alt) return shiftThinking(picker, 1);
   const field = { text: picker.query, cursor: picker.cursor };
   editDraft(field, key);
   if (field.text.includes('\n')) return { type: 'none' };
   picker.query = field.text;
   picker.cursor = field.cursor;
   reselect(picker);
   return { type: 'none' };
}

export function pickerEvent(picker: Picker, event: { ev: string; act?: string; item?: string; value?: unknown }): PickerOutcome {
   if (event.ev === 'select' && event.item) {
      picker.selected = event.item;
      if (picker.kind === 'model') syncLevels(picker);
      return { type: 'none' };
   }
   if (event.ev === 'activate' && event.item) {
      picker.selected = event.item;
      if (picker.kind === 'model') syncLevels(picker);
      return picker.kind === 'command' ? { type: 'command', name: event.item } : chosen(picker);
   }
   if (event.ev === 'action' && picker.kind === 'model' && event.act === 'level' && typeof event.value === 'string') return pickLevel(picker, event.value);
   if (event.ev === 'action' && event.act === CHOOSE_ACTION && picker.kind !== 'command') return chosen(picker);
   if (event.ev === 'action' && (event.act === 'close' || event.act === 'cancel')) return { type: 'close' };
   return { type: 'none' };
}

/**
 * The part of the draft an inline picker's query stands for, which Tern hides while it draws the query in the bar:
 * a `/command` or `@file` token without its sigil, or the whole path word.
 */
export function tokenRange(token: CommandToken): { from: number; to: number } {
   return { from: token.kind === 'path' ? token.start : token.start + 1, to: token.end };
}

export function pickerNode(picker: Picker, composerEditor: string): Node {
   const rows = shown(picker);
   // A project can hold thousands of files: a file picker sends only the rows that match.
   const files = picker.kind === 'command' && picker.token.kind !== 'command';
   const items = (files ? rows : picker.items).map(item => ({
      id: item.id,
      label: item.label,
      ...(item.detail && item.detail !== item.label ? { detail: item.detail } : {}),
      ...(item.provider ? { mark: { text: item.provider, icon: `provider:${item.provider}` } } : {}),
   }));
   const common = {
      key: 'picker',
      size: 'md',
      modal: picker.kind !== 'command',
      items,
      order: rows.map(row => row.id),
      ...(picker.selected ? { selected: picker.selected } : {}),
      total: picker.items.length,
   };
   if (files)
      return node('picker', {
         ...common,
         total: rows.length,
         noun: 'files',
         anchor: { caret: composerEditor, query: tokenRange(picker.token) },
         search: 'bar',
         query: picker.query,
         preview: 'none',
         empty: 'No matching files',
      });
   if (picker.kind === 'command')
      return node('picker', {
         ...common,
         noun: 'commands',
         anchor: { caret: composerEditor, query: tokenRange(picker.token) },
         search: 'bar',
         query: picker.query,
         preview: 'none',
         empty: 'No matching commands',
      });
   if (picker.kind === 'session') {
      const look = LIST_LOOK[picker.purpose];
      return node('picker', {
         ...common,
         title: look.title,
         noun: look.noun,
         anchor: 'composer',
         query: picker.query,
         cursor: picker.cursor,
         preview: 'none',
         empty: look.empty,
         ...(picker.current ? { current: [picker.current] } : {}),
         actions: [
            { id: 'close', label: 'Close', keys: ['escape'] },
            { id: CHOOSE_ACTION, label: look.action, keys: ['enter'], primary: true },
         ],
      });
   }
   if (picker.kind === 'choice')
      return node('picker', {
         ...common,
         title: picker.title,
         subtitle: `/${picker.command}`,
         noun: 'choices',
         anchor: 'composer',
         query: picker.query,
         cursor: picker.cursor,
         preview: 'none',
         actions: [
            { id: 'close', label: 'Close', keys: ['escape'] },
            { id: CHOOSE_ACTION, label: 'Run', keys: ['enter'], primary: true },
         ],
      });
   return node('picker', {
      ...common,
      title: 'Model',
      noun: 'models',
      anchor: 'composer',
      query: picker.query,
      cursor: picker.cursor,
      preview: 'none',
      ...(picker.current ? { current: [picker.current] } : {}),
      ...(picker.levels.length
         ? {
              level: {
                 label: 'Thinking',
                 steps: picker.levels.map(level => ({ id: level, label: level })),
                 value: picker.thinking ?? picker.levels[0],
                 keys: ['alt+left', 'alt+right'],
              },
           }
         : {}),
      actions: [
         { id: 'close', label: 'Close', keys: ['escape'] },
         { id: CHOOSE_ACTION, label: 'Use model', keys: ['enter'], primary: true },
      ],
   });
}
