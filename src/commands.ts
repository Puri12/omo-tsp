import type { PickItem } from './picker.ts';
import { contentText } from './transcript.ts';

/**
 * omo's TUI builtins, run by omo-tsp through their rpc equivalents because omo's rpc mode refuses them as
 * `interactive_only`. `parseLocal` reads one off a sent draft; the list rows are built here from rpc answers.
 */
export type LocalCommand =
   | { name: 'compact'; arg: string }
   | { name: 'rename'; arg: string }
   | { name: 'thinking'; arg: string }
   | { name: 'copy' | 'session' | 'fork' | 'tree' | 'clone' | 'trust' | 'hotkeys' | 'agents' }
   | { name: 'export'; arg: string }
   | { name: 'tui-only'; command: string };

const ALIASES: Readonly<Record<string, string>> = { name: 'rename', help: 'hotkeys' };
const WITH_ARG = new Set(['compact', 'rename', 'thinking', 'export']);
const BARE = new Set(['copy', 'session', 'fork', 'tree', 'clone', 'trust', 'hotkeys', 'agents']);

export function parseLocal(text: string, tuiOnly: readonly string[]): LocalCommand | undefined {
   const match = /^\/(\S+)(?:\s+([\s\S]*))?$/.exec(text.trim());
   if (!match) return undefined;
   const name = ALIASES[match[1] ?? ''] ?? match[1] ?? '';
   const arg = (match[2] ?? '').trim();
   if (WITH_ARG.has(name)) return { name, arg } as LocalCommand;
   if (BARE.has(name) && !arg) return { name } as LocalCommand;
   if (tuiOnly.includes(name)) return { name: 'tui-only', command: name };
   return undefined;
}

const record = (value: unknown): Record<string, unknown> =>
   typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim().slice(0, 140);

export function forkItems(data: unknown): PickItem[] {
   const messages = Array.isArray(record(data).messages) ? (record(data).messages as unknown[]) : [];
   return messages
      .map(record)
      .filter(m => typeof m.entryId === 'string')
      .map(m => ({ id: String(m.entryId), label: oneLine(String(m.text ?? '')) || '(empty prompt)' }))
      .reverse();
}

/**
 * `get_tree` as picker rows: the user prompts and assistant answers of every branch, depth-first, indented by how
 * far a row is from the branch point that leads to it. Choosing a prompt moves the leaf to its parent and puts the
 * prompt back in the composer, as omo's `/tree` does; choosing an answer moves the leaf to it.
 */
export function treeItems(data: unknown): { items: PickItem[]; leaf?: string } {
   const d = record(data);
   const roots = Array.isArray(d.tree) ? (d.tree as unknown[]) : [];
   const items: PickItem[] = [];
   const walk = (raw: unknown, depth: number): void => {
      const n = record(raw);
      const entry = record(n.entry);
      const message = record(entry.message);
      const children = Array.isArray(n.children) ? (n.children as unknown[]) : [];
      const role = message.role;
      const shown = entry.type === 'message' && (role === 'user' || role === 'assistant');
      if (shown && typeof entry.id === 'string') {
         const text = oneLine(contentText(message.content));
         if (text || role === 'user')
            items.push({
               id: entry.id,
               label: `${'  '.repeat(Math.min(depth, 12))}${role === 'user' ? '›' : '‹'} ${text || '(empty)'}`,
               ...(typeof n.label === 'string' ? { detail: n.label } : {}),
            });
      }
      const branches = children.length > 1;
      for (const child of children) walk(child, depth + (branches ? 1 : 0));
   };
   for (const root of roots) walk(root, 0);
   return { items, leaf: typeof d.leafId === 'string' ? d.leafId : undefined };
}

export function trustItems(data: unknown): { items: PickItem[]; current?: string; locked: boolean; summary: string } {
   const d = record(data);
   const choices = Array.isArray(d.choices) ? (d.choices as unknown[]).map(record) : [];
   const items = choices
      .filter(c => typeof c.choice === 'string')
      .map(c => ({ id: String(c.choice), label: String(c.label ?? c.choice), ...(typeof c.path === 'string' ? { detail: c.path } : {}) }));
   const saved = record(d.saved);
   const current = typeof saved.choice === 'string' ? saved.choice : undefined;
   const summary = `${d.projectTrusted === true ? 'Trusted' : 'Not trusted'}: ${String(d.cwd ?? '')}`;
   return { items, current, locked: d.locked === true, summary };
}

const money = (n: unknown): string => (typeof n === 'number' ? `$${n.toFixed(4)}` : '?');

export function sessionSummary(stats: unknown, name: string | undefined): string {
   const st = record(stats);
   const tokens = record(st.tokens);
   return [
      `Session${name ? ` "${name}"` : ''}`,
      `File: ${String(st.sessionFile ?? '(not saved)')}`,
      `ID: ${String(st.sessionId ?? '?')}`,
      `Messages: ${String(st.totalMessages ?? '?')} (${String(st.userMessages ?? '?')} prompts, ${String(st.toolCalls ?? '?')} tool calls)`,
      `Tokens: ${String(tokens.total ?? '?')} (input ${String(tokens.input ?? '?')}, output ${String(tokens.output ?? '?')})`,
      `Cost: ${money(st.cost)}`,
   ].join('\n');
}

export const HOTKEYS = [
   'Enter: send; while omo works, steer the running turn',
   'Alt+Enter (while omo works): queue a follow-up',
   'Shift+Enter, Alt+Enter (idle): new line',
   'Alt+↑: bring queued messages back to the composer',
   'Esc: interrupt the turn or a running !command',
   '↑ (empty draft): recall the last prompt',
   '/: commands; mid-sentence, skills as $skill:name',
   '@: mention a project file; Tab on a path completes it',
   '!command, !!command: run in omo\'s shell (!! keeps the output from the model)',
   'Ctrl+L: model picker (Alt+←/→ for thinking)',
   'Ctrl+P: next model; Shift+Tab: next thinking level',
   'Ctrl+G: edit the draft in $VISUAL/$EDITOR (else a Tern file block)',
   '? (empty draft), /hotkeys: this list',
   '/agents: subagents and background jobs (←← with an empty draft opens the tray)',
   'Ctrl+C: interrupt, else clear the draft, else quit',
   'Ctrl+D (empty draft), /exit: quit',
].join('\n');

/**
 * The command list after an omo event: `commands_changed` carries the new list, `loaded_surfaces_changed` means
 * extensions or skills changed and the list must be read again (undefined), anything else keeps `cached`.
 */
export function commandsAfter(event: { readonly type: string } & Record<string, unknown>, cached: unknown): unknown {
   if (event.type === 'commands_changed') return Array.isArray(event.commands) ? { commands: event.commands } : undefined;
   if (event.type === 'loaded_surfaces_changed') return undefined;
   return cached;
}

/** Events that say nothing to the person: background bookkeeping an extension command did not cause. */
const SILENT_EVENTS = new Set([
   'queue_update',
   'loaded_surfaces_changed',
   'commands_changed',
   'entry_appended',
   'settings_source_selected',
   'system_prompt_change',
   'extension_event',
   'background_set',
   'session_info_changed',
   'model_changed',
   'thinking_level_changed',
   'service_tier_changed',
]);
/** Extension UI requests that only update standing chrome (the footer, the title), not a command's own output. */
const SILENT_UI = new Set(['setStatus', 'setTitle', 'setSubagentCost']);

/**
 * Whether an event between a `command_invocation` and its prompt's response showed the person something. omo answers
 * the prompt only after the command's handler returned (`command_invocation`, then what it showed, then the
 * response), so a command whose handler showed nothing most likely drew a terminal-only screen.
 */
export function showsSomething(event: { readonly type: string } & Record<string, unknown>): boolean {
   if (SILENT_EVENTS.has(event.type)) return false;
   return event.type !== 'extension_ui_request' || !SILENT_UI.has(String(event.method));
}

/** The command a `widget:<command>` button runs; Tern splits an `=` in the action name into `value`. */
export function widgetCommand(act: string, value: unknown): string {
   const command = act.slice('widget:'.length);
   return value === undefined ? command : `${command}=${String(value)}`;
}
