import { stripVTControlCharacters } from 'node:util';
import { localTime } from './format.ts';
import { parseQuestions, questionDialog, type QuestionDialog } from './questions.ts';
import type { RpcEvent } from './rpc.ts';

export type ToolStatus = 'pending' | 'running' | 'done' | 'error' | 'cancelled';

export interface AgentRun {
   taskId: string;
   /** The subagent's own name (`bg-03`, `r20-notices`), when omo reports one. */
   name?: string;
   summary: string;
   status: 'running' | 'done' | 'failed' | 'aborted';
   category?: string;
   model?: string;
   tools?: number;
   tokens?: number;
   took?: number;
   result?: string;
   prompt?: string;
   /** What a foreground subagent is doing now, from the task tool's progress (`turn 2 (3 tools)`). */
   activity?: string;
   /** Model requests (turns) the subagent made so far (`run_stats.turns`). */
   turns?: number;
   /** The tool the subagent ran last, from its task log. */
   lastTool?: string;
}

/** Session work that runs on after a turn: a background shell, a detached eval cell. */
export interface BackgroundJob {
   id: string;
   kind: 'bash' | 'eval';
   title: string;
   status: 'running' | 'done';
   startedAt?: number;
   endedAt?: number;
   /** The job widget's headline (`120 rendered`) or stage. */
   headline?: string;
   /** The job widget's stage line, its blocks (`spark`, `bars`, `meter`, `stat`, `grid`, `text`) and output lines. */
   stage?: string;
   blocks?: Record<string, unknown>[];
   lines?: string[];
}

export interface MessageImage {
   data: string;
   mimeType: string;
}

export interface TurnUsage {
   elapsedMs: number;
   input: number;
   output: number;
   cost: number;
}

export interface SessionStats {
   contextTokens?: number;
   contextWindow?: number;
   cost?: number;
}

export interface Widget {
   key: string;
   lines: string[];
   placement: 'aboveEditor' | 'belowEditor';
   actions?: { label: string; command: string }[];
}

export interface QueuedInput {
   id: string;
   text: string;
   mode: 'steer' | 'followUp';
}

export interface ModelRef {
   provider: string;
   id: string;
   name?: string;
}

export type ReplyPart =
   | { type: 'thought'; text: string; live: boolean; at: number; took?: number }
   | { type: 'text'; text: string; live: boolean }
   /** The agent's handoff block (`message_end.handoffs`), folded to a row naming `now` and `next`. */
   | { type: 'handoff'; block: string; now?: string; next?: string; live: false };

export type Block =
   | { kind: 'prompt'; id: string; text: string; images: MessageImage[] }
   | { kind: 'reply'; id: string; parts: ReplyPart[]; interrupted: boolean; error?: string; usage?: TurnUsage }
   | {
        kind: 'tool';
        id: string;
        name: string;
        args: Record<string, unknown>;
        status: ToolStatus;
        output: string;
        details?: unknown;
        at?: number;
        took?: number;
        /** The subagents a `task` call started: one, or one per child of a `tasks: [...]` batch. */
        agents?: AgentRun[];
        /** For `task_output`, `task_send` and `task_cancel`: the summary of the subagent the call is about. */
        aboutAgent?: string;
        /** Images the result carried, such as a Read of a PNG. */
        images?: MessageImage[];
        /** A `!command` the person ran, not a model tool call; `hidden` is `!!`, whose output omo keeps from the model. */
        shell?: 'shared' | 'hidden';
        /** A `!command`'s request id, which omo echoes on its `bash_execution_update`s. */
        shellId?: string;
     }
   | { kind: 'notice'; id: string; text: string; tone: 'info' | 'warning' | 'error'; detail?: { head: string; lines: string[] } };

export type TodoStatus = 'pending' | 'active' | 'done' | 'dropped';
export type TodoPhase = { name: string; items: { text: string; status: TodoStatus }[] };

export type Dialog =
   | { id: string; method: 'select'; title: string; options: string[]; selected: number; optionIds?: string[] }
   | QuestionDialog
   | { id: string; method: 'confirm'; title: string; message: string }
   | { id: string; method: 'input' | 'editor'; title: string; text: string; cursor: number }
   | { id: string; method: 'unsupported'; title: string; message: string; requested: string };

export interface Transcript {
   blocks: Block[];
   todo: TodoPhase[];
   working: boolean;
   status: Map<string, string>;
   widgets: Map<string, Widget>;
   queue: QueuedInput[];
   editorText?: string;
   subagentCost?: number;
   dialogs: Dialog[];
   title?: string;
   model?: ModelRef;
   thinking?: string;
   /** The person interrupted the run: tools that end in an error now were cut short, not failed. */
   aborting?: boolean;
   turn?: { start: number; input: number; output: number; cost: number };
   stats: SessionStats;
   version?: string;
   /** When the provider last sent a byte, while omo reports it silent (`provider_wait`). */
   providerWait?: number;
   /** Background jobs by id, running and finished, in the order they started. */
   jobs: Map<string, BackgroundJob>;
   /** Requests run at the priority ("fast") service tier (`get_state.fastMode`, `service_tier_changed`). */
   fastMode?: boolean;
   /** omo's "session continuity disabled" notice shows once per session, as in its TUI. */
   continuityDisabledShown?: boolean;
   /** Times show on a 12-hour clock (Tern's `hour12`). */
   hour12?: boolean;
}

export function emptyTranscript(): Transcript {
   return { blocks: [], todo: [], working: false, status: new Map(), widgets: new Map(), queue: [], dialogs: [], stats: {}, jobs: new Map() };
}

const TODO_STATE_ENTRY = 'senpi.todo-state';
const TASK_WAKE_MESSAGE = 'omo-senpi:wake';
const TASK_COMPLETION = 'senpi-task.completion';
const MAX_OUTPUT = 20_000;
const SYSTEM_REMINDER = /<system-reminder>[\s\S]*?<\/system-reminder>/g;

let nextId = 0;
const freshId = (prefix: string): string => `${prefix}${++nextId}`;

const record = (value: unknown): Record<string, unknown> =>
   typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
const str = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

/** The text parts of a message or tool result's `content`, model-only reminders removed. */
export function contentText(content: unknown): string {
   if (typeof content === 'string') return content;
   if (!Array.isArray(content)) return '';
   return content
      .flatMap(part => (record(part).type === 'text' ? [str(record(part).text) ?? ''] : []))
      .join('\n')
      .replace(SYSTEM_REMINDER, '')
      .trim();
}

function contentImages(content: unknown): MessageImage[] {
   if (!Array.isArray(content)) return [];
   return content.flatMap(part => {
      const p = record(part);
      const data = str(p.data);
      const mimeType = str(p.mimeType);
      return p.type === 'image' && data && mimeType ? [{ data, mimeType }] : [];
   });
}

const prompt = (content: unknown): Block => ({ kind: 'prompt', id: freshId('p'), text: contentText(content), images: contentImages(content) });

const clip = (text: string): string =>
   text.length > MAX_OUTPUT ? `…\n${text.slice(text.length - MAX_OUTPUT)}` : text;

function todoPhases(state: unknown): TodoPhase[] | undefined {
   const phases = record(state).phases;
   if (!Array.isArray(phases)) return undefined;
   const statusOf: Record<string, TodoStatus> = {
      pending: 'pending',
      in_progress: 'active',
      completed: 'done',
      abandoned: 'dropped',
   };
   return phases.map(phase => ({
      name: str(record(phase).name) ?? '',
      items: (Array.isArray(record(phase).tasks) ? (record(phase).tasks as unknown[]) : []).map(task => ({
         text: str(record(task).content) ?? '',
         status: statusOf[str(record(task).status) ?? ''] ?? 'pending',
      })),
   }));
}

export const toolTodo = (details: unknown): TodoPhase[] | undefined => todoPhases(details);

function currentReply(t: Transcript): Extract<Block, { kind: 'reply' }> {
   const last = t.blocks.at(-1);
   if (last?.kind === 'reply') return last;
   const reply: Block = { kind: 'reply', id: freshId('r'), parts: [], interrupted: false };
   t.blocks.push(reply);
   return reply;
}

function findTool(t: Transcript, id: string): Extract<Block, { kind: 'tool' }> | undefined {
   for (let i = t.blocks.length - 1; i >= 0; i--) {
      const block = t.blocks[i];
      if (block?.kind === 'tool' && block.id === id) return block;
   }
   return undefined;
}

function upsertTool(t: Transcript, id: string, name: string): Extract<Block, { kind: 'tool' }> {
   const found = findTool(t, id);
   if (found) return found;
   const tool: Block = { kind: 'tool', id, name, args: {}, status: 'pending', output: '' };
   t.blocks.push(tool);
   return tool;
}

/** Drops finished replies with nothing to show: a message of tool calls only leaves one before its tools. */
function pruneEmptyReplies(t: Transcript): void {
   t.blocks = t.blocks.filter(
      b => b.kind !== 'reply' || b.parts.length > 0 || b.error !== undefined || b.interrupted
   );
}

export function modelRef(value: unknown): ModelRef | undefined {
   const model = record(value);
   const id = str(model.id);
   const provider = str(model.provider);
   return id && provider ? { id, provider, name: str(model.name) } : undefined;
}

export function notice(t: Transcript, text: string, tone: 'info' | 'warning' | 'error' = 'info'): void {
   t.blocks.push({ kind: 'notice', id: freshId('n'), text, tone });
}

function applyAssistantEvent(t: Transcript, event: Record<string, unknown>, now: number, resolvedName?: string): void {
   const type = str(event.type);
   if (type === 'thinking_start') {
      currentReply(t).parts.push({ type: 'thought', text: '', live: true, at: now });
   } else if (type === 'thinking_delta' || type === 'text_delta') {
      const reply = currentReply(t);
      const kind = type === 'thinking_delta' ? 'thought' : 'text';
      let part = reply.parts.at(-1);
      if (part?.type !== kind || !part.live) {
         part = kind === 'thought' ? { type: 'thought', text: '', live: true, at: now } : { type: 'text', text: '', live: true };
         reply.parts.push(part);
      }
      part.text += str(event.delta) ?? '';
   } else if (type === 'thinking_end') {
      const part = currentReply(t).parts.findLast(p => p.type === 'thought' && p.live);
      if (part?.type === 'thought') {
         part.live = false;
         part.took = now - part.at;
      }
   } else if (type === 'text_start') {
      currentReply(t).parts.push({ type: 'text', text: '', live: true });
   } else if (type === 'text_end') {
      const part = currentReply(t).parts.findLast(p => p.type === 'text' && p.live);
      if (part) part.live = false;
   } else if (type === 'toolcall_start' || type === 'toolcall_end') {
      // omo 5.1.149 sends `id` and `toolName` on `toolcall_start` and `toolCall` on `toolcall_end`; older omo sent the
      // message so far as `partial`.
      const content = record(event.partial).content;
      const call = record(event.toolCall ?? (Array.isArray(content) ? content[Number(event.contentIndex ?? 0)] : undefined));
      const id = str(call.id) ?? str(event.id);
      if (!id) return;
      const tool = upsertTool(t, id, resolvedName ?? str(call.name) ?? str(event.toolName) ?? 'tool');
      if (type === 'toolcall_end' && 'arguments' in call) tool.args = record(call.arguments);
   }
}

const LONG_CONTEXT_FALLBACK = 'claude_sdk_oauth_long_context_fallback';
const RESUME_FALLBACK = 'claude_sdk_oauth_resume_fallback';
const SESSION_CONTINUITY = 'claude_sdk_oauth_session_continuity';

/**
 * The recovery notices an assistant message carries in `diagnostics`, shown muted for that turn as omo's TUI shows
 * them: a long-context fallback, a lost resume, and a session continuity that was flattened or turned off.
 */
function showDiagnostics(t: Transcript, message: Record<string, unknown>): void {
   for (const diagnostic of Array.isArray(message.diagnostics) ? message.diagnostics.map(record) : []) {
      const details = record(diagnostic.details);
      const reason = str(details.reason);
      if (diagnostic.type === LONG_CONTEXT_FALLBACK)
         notice(t, str(details.message) ?? 'Claude refused the 1M context window - this request was retried on the same model at 200k');
      else if (diagnostic.type === RESUME_FALLBACK) notice(t, 'Session continuity lost - resume failed, resent the full conversation');
      else if (diagnostic.type === SESSION_CONTINUITY && details.kind === 'flatten')
         notice(t, `Session continuity degraded${reason ? ` (${reason})` : ''}`);
      else if (diagnostic.type === SESSION_CONTINUITY && details.kind === 'disabled' && (!reason || reason === 'resume_mode_off') && !t.continuityDisabledShown) {
         t.continuityDisabledShown = true;
         notice(t, 'Session continuity disabled (resumeMode: off) - resending the conversation each turn');
      }
   }
}

/**
 * omo's live background set (`background_set`): every item running now. A job that left the set finished; omo does
 * not say how, so it is done.
 */
function applyBackgroundSet(t: Transcript, items: unknown, now: number): void {
   const live = new Set<string>();
   for (const item of Array.isArray(items) ? items.map(record) : []) {
      const id = str(item.id);
      if (!id) continue;
      live.add(id);
      const known = t.jobs.get(id);
      const started = num(item.startedAtMs);
      t.jobs.set(id, {
         ...known,
         id,
         kind: item.kind === 'eval_cell' ? 'eval' : 'bash',
         title: known?.title ?? str(item.description) ?? id,
         status: 'running',
         ...(started ? { startedAt: started } : {}),
      });
   }
   for (const job of t.jobs.values())
      if (job.status === 'running' && !live.has(job.id)) Object.assign(job, { status: 'done', endedAt: now });
}

/** omo's job widgets (`job_widget_state`, v1): display titles and headlines of long background shells. */
function applyJobWidgets(t: Transcript, data: Record<string, unknown>, now: number): void {
   if (data.v !== 1 || !Array.isArray(data.jobs)) return;
   for (const job of data.jobs.map(record)) {
      const id = str(job.id);
      // Task jobs are the subagents the tray already shows from their task calls.
      if (!id || job.kind !== 'bash') continue;
      const known = t.jobs.get(id);
      if (job.state === 'skipped') {
         // omo gave this widget up and sends no more of it: what it last showed would stay as if it were current.
         if (known) t.jobs.set(id, { ...known, headline: undefined, stage: undefined, blocks: undefined, lines: undefined });
         continue;
      }
      const view = record(job.view);
      const headline = record(view.headline);
      const done = job.state === 'done';
      const blocks = Array.isArray(view.blocks) ? view.blocks.map(record).filter(block => JOB_BLOCKS.has(str(block.kind) ?? '')) : undefined;
      const lines = Array.isArray(view.lines) ? view.lines.filter((line): line is string => typeof line === 'string') : undefined;
      t.jobs.set(id, {
         ...known,
         id,
         kind: 'bash',
         title: str(view.title) ?? known?.title ?? id,
         status: done ? 'done' : (known?.status ?? 'running'),
         headline: [str(headline.text), str(headline.label)].filter(Boolean).join(' ') || str(view.stage) || known?.headline,
         ...(str(view.stage) ? { stage: str(view.stage) } : {}),
         ...(blocks?.length ? { blocks } : {}),
         ...(lines?.length ? { lines } : {}),
         ...(done && known?.status !== 'done' ? { endedAt: num(job.updatedAtMs) ?? now } : {}),
      });
   }
}

/** The job widget block kinds omo-tsp draws; others are ignored, as omo asks. */
const JOB_BLOCKS = new Set(['spark', 'bars', 'meter', 'stat', 'grid', 'text']);

/**
 * Folds each handoff block of a finished reply: the paragraph becomes its `answer` as reply text, then a `Handoff`
 * row naming `now` and `next` that opens to the block as written.
 */
function foldHandoffs(reply: Extract<Block, { kind: 'reply' }>, handoffs: unknown): void {
   for (const handoff of Array.isArray(handoffs) ? handoffs.map(record) : []) {
      const block = str(handoff.block);
      if (!block) continue;
      const at = reply.parts.findIndex(part => part.type === 'text' && part.text.includes(block));
      const part = reply.parts[at];
      if (part?.type !== 'text') continue;
      const split = part.text.indexOf(block);
      const before = part.text.slice(0, split).trimEnd();
      const after = part.text.slice(split + block.length).trimStart();
      const answer = str(handoff.answer);
      const row: ReplyPart = { type: 'handoff', block, live: false, ...(str(handoff.now) ? { now: str(handoff.now) } : {}), ...(str(handoff.next) ? { next: str(handoff.next) } : {}) };
      const text = (value: string): ReplyPart[] => (value ? [{ type: 'text', text: value, live: false }] : []);
      reply.parts.splice(at, 1, ...text([before, answer].filter(Boolean).join('\n\n')), row, ...text(after));
   }
}

const HANDOFF_LABEL = /(?:\*{1,2})?\b(Ask|wanted|For you|You need|Now|Next)(?:\*{1,2})?\s*[:\uFF1A](?:\*{1,2})?/gu;
const FENCE_LINE = /^\s*(?:```|~~~)/u;

interface HandoffBlock {
   block: string;
   answer?: string;
   now?: string;
   next?: string;
}

/** One trimmed paragraph as a handoff block, following omo's own parser (claude and gpt shapes); else undefined. */
function parseHandoff(paragraph: string): HandoffBlock | undefined {
   const labels = [...paragraph.matchAll(HANDOFF_LABEL)].map(match => ({ name: match[1] ?? '', start: match.index, end: match.index + match[0].length }));
   if (labels.length === 0) return undefined;
   const slots = new Map<string, string>();
   labels.forEach((label, at) => {
      const value = paragraph
         .slice(label.end, labels[at + 1]?.start ?? paragraph.length)
         .trim()
         .replace(/\s+-$/u, '');
      if (value) slots.set(label.name, value);
   });
   const lead = paragraph.slice(0, labels[0]?.start).trim();
   const order = labels.map(label => label.name).join(',');
   let answer: string | undefined;
   if ((order === 'Ask,wanted,For you,Now,Next' || order === 'Ask,For you,Now,Next') && lead === '') answer = slots.get('For you');
   else if (order === 'You need,Now,Next' && lead !== '') answer = slots.has('You need') ? `${lead} ${slots.get('You need')}` : lead;
   else return undefined;
   const now = slots.get('Now');
   const next = slots.get('Next');
   return { block: paragraph, ...(answer ? { answer } : {}), ...(now ? { now } : {}), ...(next ? { next } : {}) };
}

/** A restored reply text split into its plain paragraphs and handoff blocks; paragraphs in or holding a code fence stay text. */
function splitHandoffBlocks(text: string): (string | HandoffBlock)[] {
   const out: (string | HandoffBlock)[] = [];
   let plain: string[] = [];
   let fenced = false;
   for (const paragraph of text.split(/\n[ \t]*\n/u)) {
      const fences = paragraph.split('\n').filter(line => FENCE_LINE.test(line)).length;
      const handoff = fenced || fences > 0 ? undefined : parseHandoff(paragraph.trim());
      if (fences % 2 === 1) fenced = !fenced;
      if (!handoff) {
         plain.push(paragraph);
         continue;
      }
      if (plain.length) out.push(plain.join('\n\n'));
      plain = [];
      out.push(handoff);
   }
   if (plain.length) out.push(plain.join('\n\n'));
   return out;
}

/** A restored text part as reply parts, each handoff block folded as `foldHandoffs` folds a live one. */
function restoredText(text: string): ReplyPart[] {
   const pieces = splitHandoffBlocks(text);
   if (pieces.every(piece => typeof piece === 'string')) return [{ type: 'text', text, live: false }];
   const parts: ReplyPart[] = [];
   let pending = '';
   for (const piece of pieces) {
      if (typeof piece === 'string') {
         pending = [pending, piece.trim()].filter(Boolean).join('\n\n');
         continue;
      }
      const lead = [pending, piece.answer ?? ''].filter(Boolean).join('\n\n');
      if (lead) parts.push({ type: 'text', text: lead, live: false });
      pending = '';
      parts.push({ type: 'handoff', block: piece.block, live: false, ...(piece.now ? { now: piece.now } : {}), ...(piece.next ? { next: piece.next } : {}) });
   }
   if (pending) parts.push({ type: 'text', text: pending, live: false });
   return parts;
}

/** `skill_invocation`: the skills a prompt expanded, in order, as one muted line. */
function showSkills(t: Transcript, skills: unknown): void {
   const names = (Array.isArray(skills) ? skills.map(record) : []).flatMap(skill => {
      const name = str(skill.name);
      return name ? [`${name}${str(skill.syntax) ? ` (${str(skill.syntax)})` : ''}`] : [];
   });
   if (names.length) notice(t, `Skill${names.length > 1 ? 's' : ''}: ${names.join(', ')}`);
}

function endAssistantMessage(t: Transcript, message: Record<string, unknown>, handoffs?: unknown): void {
   const last = t.blocks.findLast(b => b.kind === 'reply');
   const stop = str(message.stopReason);
   const usage = record(message.usage);
   if (t.turn) {
      t.turn.input += (num(usage.input) ?? 0) + (num(usage.cacheRead) ?? 0) + (num(usage.cacheWrite) ?? 0);
      t.turn.output += num(usage.output) ?? 0;
      t.turn.cost += num(record(usage.cost).total) ?? 0;
   }
   if (last?.kind === 'reply') {
      for (const part of last.parts) part.live = false;
      foldHandoffs(last, handoffs);
      if (stop === 'error') last.error = str(message.errorMessage) ?? 'The request failed.';
      if (stop === 'aborted') last.interrupted = true;
   } else if (stop === 'error') {
      notice(t, str(message.errorMessage) ?? 'The request failed.', 'error');
   }
   pruneEmptyReplies(t);
   showDiagnostics(t, message);
}

const num = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);
const compactCount = (value: unknown): string | undefined => {
   const n = num(value);
   if (n === undefined) return undefined;
   if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
   if (n >= 1_000) return `${Math.round(n / 1_000)}K`;
   return String(n);
};

function agentStatus(status: unknown): AgentRun['status'] {
   if (status === 'completed') return 'done';
   if (status === 'cancelled' || status === 'aborted') return 'aborted';
   if (status === 'failed' || status === 'error') return 'failed';
   return 'running';
}

type ToolBlock = Extract<Block, { kind: 'tool' }>;

const PROGRESS_STATES = new Set(['running', 'completed', 'failed', 'cancelled']);

/**
 * One progress line minus its summary, category, state and rate:
 * `alpha · category:quick(…) · turn 1 (1 tool) · running · 361000 tok/s` reads `turn 1 (1 tool)`.
 */
const activityOf = (line: string): string | undefined =>
   line
      .split(' · ')
      .slice(2)
      .filter(part => !PROGRESS_STATES.has(part) && !part.endsWith('tok/s'))
      .join(' · ') || undefined;

/** A batch result's answers by task id: `1. st_a (completed): ALPHA\n\n[task_id: st_a - …]`. */
function batchAnswers(text: string): Map<string, string> {
   const answers = new Map<string, string>();
   for (const match of text.matchAll(/^\d+\. (\S+) \([^)]*\): ([\s\S]*?)\n\n\[task_id: \1\b[^\]]*\]/gm)) answers.set(match[1] ?? '', (match[2] ?? '').trim());
   return answers;
}

/**
 * Reads the subagents a `task` call reports into agent rows, keeping what earlier progress reported: the final
 * result of a batch lists only ids and states, its updates carry the summaries and models.
 */
function updateAgents(tool: ToolBlock, details: Record<string, unknown>, isError: boolean): void {
   const items = Array.isArray(details.items) ? details.items.map(record) : undefined;
   const specs = Array.isArray(tool.args.tasks) ? tool.args.tasks.map(record) : [tool.args];
   const reports = items ?? (str(details.task_id) ? [details] : []);
   if (!reports.length) return;
   const lines = (str(record(details.progress).activity) ?? '').split('\n');
   tool.agents = reports.map((report, index) => {
      const spec = specs[index] ?? {};
      const taskId = str(report.task_id) ?? '';
      const known = tool.agents?.find(run => run.taskId === taskId);
      const stats = record(report.run_stats);
      const status = isError ? 'failed' : agentStatus(report.status);
      const run: AgentRun = {
         ...known,
         taskId,
         name: str(report.name) ?? str(spec.name) ?? known?.name,
         summary: str(report.task_summary) ?? str(spec.task_summary) ?? known?.summary ?? 'Subagent',
         status,
         category: str(report.category) ?? str(spec.category) ?? known?.category,
         model: str(record(report.resolved_model).display) ?? str(record(report.resolved_model).model_id) ?? known?.model,
         prompt: str(spec.prompt) ?? known?.prompt,
         activity: status === 'running' ? (activityOf(lines[index] ?? '') ?? known?.activity) : undefined,
      };
      const live = [num(report.toolCalls), num(report.tokens)];
      for (const [key, value] of [['took', num(report.duration_ms) ?? num(stats.runtime_ms)], ['tools', num(stats.tool_calls) ?? live[0]], ['tokens', num(stats.total_tokens) ?? live[1]], ['turns', num(stats.turns)]] as const)
         if (value !== undefined) run[key] = value;
      return Object.fromEntries(Object.entries(run).filter(([, value]) => value !== undefined)) as unknown as AgentRun;
   });
}

/** The subagent a `task_output`, `task_send` or `task_cancel` call is about. */
export const TASK_OPS = new Set(['task_output', 'task_send', 'task_cancel']);
const taskRef = (args: Record<string, unknown>): string | undefined => str(args.to) ?? str(args.task_id) ?? str(args.name);
const findRun = (t: Transcript, taskId: string | undefined): AgentRun | undefined =>
   taskId === undefined ? undefined : t.blocks.flatMap(b => (b.kind === 'tool' && b.agents) || []).find(run => run.taskId === taskId);

/** What a call on a subagent did to it: a message wakes it, a cancel stops it, a status read refreshes it. */
function applyTaskOp(t: Transcript, tool: ToolBlock, isError: boolean, details: Record<string, unknown>): void {
   const run = findRun(t, taskRef(tool.args));
   if (!run || isError) return;
   const status =
      tool.name === 'task_cancel' ? 'cancelled' : tool.name === 'task_output' ? str(record(details.snapshot).status) : str(details.status);
   if (status) run.status = agentStatus(status);
   if (run.status !== 'running') delete run.activity;
   else if (tool.name === 'task_send') run.activity = 'message received';
}

/**
 * Live progress of a background subagent from its task log (`senpi-task/logs/<task id>.jsonl`), which omo writes
 * as the child works but never sends over rpc: tool calls so far and the latest one.
 */
export function applyTaskLog(run: AgentRun, log: string): void {
   applyTaskLogCount(run, countTaskLogLines(log.split('\n'), { tools: 0 }));
}

/** Tool calls a task log holds so far and the latest one's name. */
export interface TaskLogCount {
   tools: number;
   lastTool?: string;
}

/** Adds the tool calls of task log lines to `count`, so a log read in pieces counts as the whole would. */
export function countTaskLogLines(lines: Iterable<string>, count: TaskLogCount): TaskLogCount {
   for (const line of lines) {
      if (!line.trim()) continue;
      let entry: Record<string, unknown>;
      try {
         entry = record(JSON.parse(line));
      } catch {
         continue;
      }
      if (entry.type !== 'tool_execution') continue;
      count.tools++;
      count.lastTool = str(record(entry.payload).tool) ?? count.lastTool;
   }
   return count;
}

/** Shows a task log's count on a running subagent's row; false when that changed nothing. */
export function applyTaskLogCount(run: AgentRun, count: TaskLogCount): boolean {
   if (run.status !== 'running' || !count.tools) return false;
   const activity = `${count.lastTool} · ${count.tools} tool call${count.tools === 1 ? '' : 's'}`;
   if (run.tools === count.tools && run.activity === activity) return false;
   run.tools = count.tools;
   if (count.lastTool) run.lastTool = count.lastTool;
   run.activity = activity;
   return true;
}

function finishTool(t: Transcript, tool: ToolBlock, isError: boolean, content: unknown, details: unknown): void {
   tool.status = isError ? 'error' : 'done';
   tool.output = clip(contentText(content));
   tool.details = details;
   const images = contentImages(content);
   if (images.length) tool.images = images;
   if (TASK_OPS.has(tool.name)) {
      tool.aboutAgent = findRun(t, taskRef(tool.args))?.summary;
      applyTaskOp(t, tool, isError, record(details));
   }
   if (tool.name !== 'task') return;
   updateAgents(tool, record(details), isError);
   const text = contentText(content);
   const [only, ...more] = tool.agents ?? [];
   // A foreground task answers in the tool result; a background one answers later, in its wake message.
   if (only && !more.length && only.status !== 'running') only.result = text.replace(/\s*\[task_id: [^\]]*\]\s*$/, '').trim() || only.result;
   if (!more.length) return;
   const answers = batchAnswers(text);
   for (const run of tool.agents ?? []) run.result = answers.get(run.taskId) ?? run.result;
}

const timestamp = (value: unknown): number | undefined => {
   const n = num(value);
   return n;
};

/** Fills subagent rows from the `senpi-task.completion` records a task wake message carries. */
function applyTaskCompletions(t: Transcript, message: Record<string, unknown>): void {
   for (const producer of Array.isArray(record(message.details).producerDetails) ? (record(message.details).producerDetails as unknown[]) : []) {
      if (record(producer).customType !== TASK_COMPLETION) continue;
      const completions = record(producer).details;
      for (const completion of Array.isArray(completions) ? completions.map(record) : []) {
         const run = t.blocks.flatMap(b => (b.kind === 'tool' && b.agents) || []).find(agent => agent.taskId === completion.task_id);
         if (!run) continue;
         const stats = record(completion.run_stats);
         Object.assign(run, {
            status: agentStatus(completion.status),
            name: str(completion.name) ?? run.name,
            model: str(record(completion.resolved_model).display) ?? run.model,
            tools: num(stats.tool_calls),
            tokens: num(stats.total_tokens) ?? num(completion.tokens),
            took: num(completion.duration_ms),
            result: str(completion.final_response),
         });
      }
   }
}

/** Hangs the finished turn's time, tokens and cost under its last reply, as omp's turn footer. */
function closeTurn(t: Transcript, now: number): void {
   const turn = t.turn;
   t.turn = undefined;
   const reply = t.blocks.findLast(b => b.kind === 'reply');
   if (!turn || reply?.kind !== 'reply' || turn.input + turn.output === 0) return;
   reply.usage = { elapsedMs: now - turn.start, input: turn.input, output: turn.output, cost: turn.cost };
}

export function applySessionStats(t: Transcript, data: unknown): void {
   const stats = record(data);
   const context = record(stats.contextUsage);
   t.stats = { contextTokens: num(context.tokens), contextWindow: num(context.contextWindow), cost: num(stats.cost) };
}

function settleOpenWork(t: Transcript): void {
   for (const block of t.blocks) {
      if (block.kind === 'tool' && (block.status === 'pending' || block.status === 'running')) block.status = 'cancelled';
      if (block.kind === 'reply') for (const part of block.parts) part.live = false;
   }
   pruneEmptyReplies(t);
}

/** Fields of an extension UI request that only a request waiting for an answer carries. */
const ANSWER_FIELDS = ['options', 'timeout', 'placeholder', 'prefill', 'questions'];

/** What a request omo-tsp cannot show says, for the person to read before they dismiss it. */
/** Request fields that frame a request rather than say anything: not repeated in its summary. */
const REQUEST_FRAME = new Set(['type', 'id', 'method', 'title', 'message', 'options', 'questions', 'timeout']);
const SUMMARY_VALUE_CHARS = 300;

/** Everything a request carries, so one omo-tsp cannot draw still shows what it said. */
function requestSummary(event: RpcEvent): string {
   const lines = [str(event.message)];
   if (Array.isArray(event.options)) lines.push(`Options: ${event.options.map(String).join(', ') || '(none)'}`);
   if (Array.isArray(event.questions))
      for (const q of event.questions.map(record)) lines.push(`- ${str(q.question) ?? str(q.header) ?? ''}`);
   for (const [key, value] of Object.entries(event)) {
      if (REQUEST_FRAME.has(key) || value === undefined || value === null || value === '') continue;
      const text = typeof value === 'object' ? (Array.isArray(value) && value.every(v => typeof v === 'string') ? value.join(' | ') : JSON.stringify(value)) : String(value);
      lines.push(`${key}: ${text.length > SUMMARY_VALUE_CHARS ? `${text.slice(0, SUMMARY_VALUE_CHARS)}…` : text}`);
   }
   return lines.filter(Boolean).join('\n');
}

/**
 * Folds one extension UI request into the transcript. A dialog waits in `t.dialogs` for the person's answer;
 * omo-tsp never answers a dialog on its own, so a request it cannot draw is still shown and dismissed by hand.
 */
export function applyUiRequest(t: Transcript, event: RpcEvent): void {
   const id = str(event.id) ?? '';
   const method = str(event.method);
   const title = str(event.title) ?? '';
   if (t.dialogs.some(dialog => dialog.id === id)) return;
   switch (method) {
      case 'setStatus': {
         const key = str(event.statusKey) ?? '';
         const text = stripVTControlCharacters(str(event.statusText) ?? '')
            .replace(/[\u00a0\u200b]+/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
         if (text) t.status.set(key, text);
         else t.status.delete(key);
         return;
      }
      case 'notify': {
         const tone = str(event.notifyType);
         notice(t, str(event.message) ?? '', tone === 'error' ? 'error' : tone === 'warning' ? 'warning' : 'info');
         return;
      }
      case 'select': {
         const options = Array.isArray(event.options) ? event.options.map(String) : [];
         const ids = Array.isArray(event.optionIds) ? event.optionIds.map(String) : [];
         if (options.length)
            t.dialogs.push({ id, method, title, options, selected: 0, ...(ids.length === options.length ? { optionIds: ids } : {}) });
         else t.dialogs.push({ id, method: 'unsupported', title, message: 'omo offered no choices.', requested: method });
         return;
      }
      case 'question': {
         const questions = parseQuestions(event.questions);
         if (questions.length) t.dialogs.push(questionDialog(id, title, questions));
         else t.dialogs.push({ id, method: 'unsupported', title, message: requestSummary(event), requested: method });
         return;
      }
      case 'confirm':
         t.dialogs.push({ id, method, title, message: str(event.message) ?? '' });
         return;
      case 'input':
      case 'editor': {
         const text = str(event.prefill) ?? '';
         t.dialogs.push({ id, method, title, text, cursor: text.length });
         return;
      }
      case 'setTitle':
         t.title = str(event.title) ?? t.title;
         return;
      case 'setWidget':
         {
            const key = str(event.widgetKey) ?? '';
            const lines = Array.isArray(event.widgetLines) ? event.widgetLines.filter((line): line is string => typeof line === 'string') : [];
            if (!key) return;
            if (!lines.length) t.widgets.delete(key);
            else
               t.widgets.set(key, {
                  key,
                  lines,
                  placement: event.widgetPlacement === 'belowEditor' ? 'belowEditor' : 'aboveEditor',
                  actions: Array.isArray(event.widgetActions)
                     ? event.widgetActions.flatMap(action => {
                          const a = record(action);
                          const label = str(a.label);
                          const command = str(a.command);
                          return label && command ? [{ label, command }] : [];
                       })
                     : undefined,
               });
            return;
         }
      case 'set_editor_text':
         t.editorText = str(event.text) ?? '';
         return;
      case 'setSubagentCost':
         t.subagentCost = num(event.costUsd);
         return;
      default: {
         const requested = method ?? 'unknown';
         if (ANSWER_FIELDS.some(field => field in event))
            t.dialogs.push({ id, method: 'unsupported', title, message: requestSummary(event), requested });
         else {
            // One notice per kind, moved to the end with the latest content: a request sent on every change
            // (a footer, a progress line) keeps what it last said without stacking a notice per update.
            const key = `ui-${requested}`;
            const at = t.blocks.findIndex(b => b.kind === 'notice' && b.id === key);
            if (at >= 0) t.blocks.splice(at, 1);
            const summary = requestSummary(event);
            t.blocks.push({ kind: 'notice', id: key, text: `omo-tsp cannot show the ${requested} request${title ? ` "${title}"` : ''}.${summary ? `\n${summary}` : ''}`, tone: 'warning' });
         }
      }
   }
}

const CUSTOM_NOTICE_LINES = 3;
const MARKUP_TAG = /<\/?[a-z][\w:-]*(?:\s[^>]*)?>/g;

/**
 * A custom message an extension marked `display: true`, the ones omo's TUI shows (a loop-guard warning, a terminal
 * restore digest), as a notice; a long one keeps its first line and folds the rest. Hidden ones are model context.
 */
function showCustomMessage(t: Transcript, message: Record<string, unknown>): void {
   if (message.display !== true) return;
   const raw = typeof message.content === 'string' ? message.content : (Array.isArray(message.content) ? message.content.map(part => str(record(part).text) ?? '').join('\n') : '');
   const lines = raw.replace(MARKUP_TAG, '').trim().split('\n').map(line => line.trimEnd()).filter(Boolean);
   if (!lines.length) return;
   const tone = /guard|interrupt|violation/i.test(str(message.customType) ?? '') ? 'warning' : 'info';
   const [first = '', ...rest] = lines;
   t.blocks.push({
      kind: 'notice',
      id: freshId('n'),
      tone,
      text: lines.length > CUSTOM_NOTICE_LINES ? first : lines.join('\n'),
      ...(lines.length > CUSTOM_NOTICE_LINES ? { detail: { head: `${rest.length} more line${rest.length === 1 ? '' : 's'}`, lines: rest } } : {}),
   });
}

export function applyEvent(t: Transcript, event: RpcEvent, now: number): void {
   switch (event.type) {
      case 'message_start': {
         const message = record(event.message);
         if (message.role === 'user') t.blocks.push(prompt(message.content));
         else if (message.role === 'assistant') t.blocks.push({ kind: 'reply', id: freshId('r'), parts: [], interrupted: false });
         else if (message.customType === TASK_WAKE_MESSAGE) applyTaskCompletions(t, message);
         else if (message.role === 'custom') showCustomMessage(t, message);
         return;
      }
      case 'message_update':
         t.providerWait = undefined;
         applyAssistantEvent(t, record(event.assistantMessageEvent), now, str(event.resolvedToolName));
         return;
      case 'message_end': {
         const message = record(event.message);
         if (message.role === 'assistant') endAssistantMessage(t, message, event.handoffs);
         return;
      }
      case 'skill_invocation':
         showSkills(t, event.skills);
         return;
      case 'service_tier_changed':
         t.fastMode = event.fastMode === true;
         return;
      case 'tool_execution_start': {
         const tool = upsertTool(t, str(event.toolCallId) ?? freshId('t'), str(event.toolName) ?? 'tool');
         tool.args = record(event.args);
         tool.status = 'running';
         tool.at = now;
         if (TASK_OPS.has(tool.name)) tool.aboutAgent = findRun(t, taskRef(tool.args))?.summary;
         return;
      }
      case 'tool_execution_update': {
         const tool = findTool(t, str(event.toolCallId) ?? '');
         if (!tool) return;
         tool.output = clip(contentText(record(event.partialResult).content));
         if (tool.name === 'task') updateAgents(tool, record(record(event.partialResult).details), false);
         return;
      }
      case 'tool_execution_end': {
         const tool = findTool(t, str(event.toolCallId) ?? '');
         if (!tool) return;
         const result = record(event.result);
         finishTool(t, tool, event.isError === true, result.content, result.details);
         if (tool.status === 'error' && t.aborting) tool.status = 'cancelled';
         if (tool.at !== undefined) tool.took = now - tool.at;
         return;
      }
      case 'entry_appended': {
         const entry = record(event.entry);
         if (entry.type === 'custom' && entry.customType === TODO_STATE_ENTRY) t.todo = todoPhases(entry.data) ?? t.todo;
         return;
      }
      case 'bash_execution_update': {
         // omo echoes the `bash` request id; an omo that does not is matched to the latest running command.
         const id = str(event.id);
         const running = (block: Block): boolean => block.kind === 'tool' && block.shell !== undefined && block.status === 'running';
         const shell = (id && t.blocks.findLast(block => running(block) && block.kind === 'tool' && block.shellId === id)) || t.blocks.findLast(running);
         if (shell?.kind === 'tool') shell.output = (shell.output + (str(event.delta) ?? '')).slice(-MAX_OUTPUT);
         return;
      }
      case 'queue_update':
         t.queue = queuedInputs(event.ordered);
         return;
      case 'session_info_changed':
         t.title = str(event.name) ?? t.title;
         return;
      case 'model_changed':
         t.model = modelRef(event.model) ?? t.model;
         t.thinking = str(event.thinkingLevel) ?? t.thinking;
         return;
      case 'thinking_level_changed':
         t.thinking = str(event.level) ?? t.thinking;
         return;
      case 'auto_retry_start':
         notice(t, `Retrying (${String(event.attempt ?? '?')}/${String(event.maxAttempts ?? '?')}): ${str(event.errorMessage) ?? 'request failed'}`, 'warning');
         return;
      case 'auto_retry_end':
         notice(t, event.success === true ? `Retry succeeded on attempt ${String(event.attempt ?? '?')}.` : `Retry failed after attempt ${String(event.attempt ?? '?')}: ${str(event.finalError) ?? 'no retry remains.'}`, event.success === true ? 'info' : 'error');
         return;
      case 'retry_fallback_applied':
         notice(t, `Fallback: ${str(event.from) ?? 'current model'} → ${str(event.to) ?? 'next model'} (${str(event.reason) ?? 'unknown reason'}${str(event.chainKey) ? `, ${event.chainKey}` : ''}).`, 'warning');
         return;
      case 'retry_fallback_exhausted':
         {
            const failures = Array.isArray(event.failures) ? event.failures.map(record) : [];
            const lines = failures.map(f => `${str(f.model) ?? 'model'} (${str(f.reason) ?? 'error'}): ${str(f.error) ?? ''}`.trim());
            t.blocks.push({
               kind: 'notice',
               id: freshId('n'),
               text: `Fallback exhausted (${str(event.chainKey) ?? 'chain'}): ${str(event.lastError) ?? 'all models failed.'}`,
               tone: 'error',
               ...(lines.length ? { detail: { head: `${lines.length} model${lines.length === 1 ? '' : 's'} failed`, lines } } : {}),
            });
         }
         return;
      case 'extension_error': {
         // `error` is the raw message; omo's `notice` is the text meant for a person.
         const shown = record(event.notice);
         const title = str(shown.title);
         const detail = str(shown.detail);
         notice(
            t,
            title || detail ? [title, detail].filter(Boolean).join('\n') : `${str(event.extensionPath) ?? 'extension'}: ${str(event.error) ?? 'error'}`,
            shown.kind === 'error' ? 'error' : 'warning'
         );
         return;
      }
      case 'retry_fallback_unavailable': {
         const reset = num(event.resetAt);
         notice(
            t,
            `${str(event.model) ?? 'The model'} hit a usage limit and has no fallback model: ${str(event.error) ?? 'the request failed.'}${reset ? ` Resets ${localTime(reset, t.hour12)}.` : ''}`,
            'error'
         );
         return;
      }
      case 'transcript_write_failed':
         notice(t, `The session file did not save a${event.role === 'assistant' ? 'n' : ''} ${str(event.role) ?? 'message'} message, so a reloaded session will not have it: ${str(event.errorMessage) ?? 'unknown error.'}`, 'error');
         return;
      case 'session_recovered':
         notice(t, str(event.notice) ?? `The session file's last record was incomplete and was set aside${str(event.backupPath) ? ` in ${event.backupPath}` : ''}.`, 'warning');
         return;
      case 'provider_wait':
         t.providerWait = num(event.silentSince);
         return;
      case 'background_set':
         applyBackgroundSet(t, event.items, now);
         return;
      case 'extension_event':
         if (event.name === 'job_widget_state') applyJobWidgets(t, record(event.data), now);
         return;
      case 'question_resolved': {
         const open = t.dialogs.find(dialog => dialog.id === str(event.id));
         t.dialogs = t.dialogs.filter(dialog => dialog !== open);
         // A question that ends unanswered says so instead of vanishing from the composer.
         if (open && (event.outcome === 'timed_out' || event.outcome === 'cancelled'))
            notice(t, `The question${open.title ? ` "${open.title}"` : ''} ${event.outcome === 'timed_out' ? 'timed out' : 'was cancelled'} without an answer.`, 'warning');
         return;
      }
      case 'compaction_start':
      case 'auto_compaction_start':
         notice(t, `Compacting the context…${str(event.reason) ? ` (${event.reason})` : ''}`);
         return;
      case 'compaction_end': {
         if (event.aborted === true) notice(t, 'Context compaction cancelled.', 'warning');
         else if (event.result === null || event.result === undefined) notice(t, `Context compaction failed: ${str(event.errorMessage) ?? 'unknown error.'}`, 'error');
         else {
            const result = record(event.result);
            const before = compactCount(result.tokensBefore);
            const after = compactCount(result.estimatedTokensAfter);
            notice(t, `Context compacted${before && after ? ` (${before} → ${after} tokens)` : ''}${event.willRetry === true ? '; retrying prompt.' : '.'}`);
         }
         return;
      }
      case 'agent_start':
         t.working = true;
         t.turn ??= { start: now, input: 0, output: 0, cost: 0 };
         return;
      case 'agent_settled':
         t.working = false;
         t.aborting = false;
         t.providerWait = undefined;
         settleOpenWork(t);
         closeTurn(t, now);
         return;
   }
}

/** omo's ordered queue (`queue_update.ordered`, `get_state.ordered`) as the inputs waiting for a turn. */
export function queuedInputs(ordered: unknown): QueuedInput[] {
   if (!Array.isArray(ordered)) return [];
   return ordered.flatMap(raw => {
      const entry = record(raw);
      const id = str(entry.queuedId);
      const text = str(entry.text);
      if (!id || text === undefined) return [];
      return [{ id, text, mode: entry.mode === 'followUp' ? 'followUp' : 'steer' } as QueuedInput];
   });
}

export function loadMessages(t: Transcript, data: unknown): void {
   const messages = record(data).messages;
   if (!Array.isArray(messages)) return;
   for (const raw of messages) {
      const message = record(raw);
      if (message.role === 'user') {
         t.blocks.push(prompt(message.content));
      } else if (message.role === 'assistant') {
         const reply: Extract<Block, { kind: 'reply' }> = { kind: 'reply', id: freshId('r'), parts: [], interrupted: false };
         t.blocks.push(reply);
         for (const part of Array.isArray(message.content) ? message.content.map(record) : []) {
            if (part.type === 'thinking' && str(part.thinking)) {
               const started = num(part.startedAt);
               const ended = num(part.endedAt);
               reply.parts.push({ type: 'thought', text: str(part.thinking) ?? '', live: false, at: 0, ...(started !== undefined && ended !== undefined ? { took: Math.max(0, ended - started) } : {}) });
            } else if (part.type === 'text' && str(part.text)) {
               const text = str(part.text) ?? '';
               reply.parts.push(...(part.audience === 'model' ? [{ type: 'text' as const, text, live: false }] : restoredText(text)));
            } else if (part.type === 'toolCall' && str(part.id)) {
               const tool: Extract<Block, { kind: 'tool' }> = {
                  kind: 'tool',
                  id: str(part.id) ?? '',
                  name: str(part.name) ?? 'tool',
                  args: record(part.arguments),
                  status: 'done',
                  output: '',
                  at: timestamp(message.timestamp),
               };
               t.blocks.push(tool);
            }
         }
         if (message.stopReason === 'error') reply.error = str(message.errorMessage) ?? 'The request failed.';
         else if (message.stopReason === 'aborted' && reply.parts.length) reply.interrupted = true;
         if (reply.parts.length === 0 && reply.error === undefined) t.blocks.splice(t.blocks.indexOf(reply), 1);
         showDiagnostics(t, message);
      } else if (message.role === 'toolResult') {
         const tool = findTool(t, str(message.toolCallId) ?? '');
         if (!tool) continue;
         finishTool(t, tool, message.isError === true, message.content, message.details);
         const ended = timestamp(message.timestamp);
         if (ended !== undefined) {
            if (tool.at !== undefined) tool.took = Math.max(0, ended - tool.at);
            else tool.took = ended;
         }
         if (tool.name === 'todo') t.todo = toolTodo(message.details) ?? t.todo;
      } else if (message.role === 'bashExecution') {
         const shell = shellBlock(str(message.command) ?? '', message.excludeFromContext === true, timestamp(message.timestamp) ?? 0);
         finishShell(shell, message);
         t.blocks.push(shell);
      } else if (message.role === 'compactionSummary' || message.role === 'branchSummary') {
         const before = compactCount(message.tokensBefore);
         const lines = (str(message.summary) ?? '').trim().split('\n');
         t.blocks.push({
            kind: 'notice',
            id: freshId('n'),
            tone: 'info',
            text: message.role === 'compactionSummary' ? `Context compacted${before ? ` from ${before} tokens` : ''}.` : 'Summary of the branch left behind.',
            ...(lines.some(Boolean) ? { detail: { head: 'Summary', lines } } : {}),
         });
      } else if (message.customType === TASK_WAKE_MESSAGE) {
         applyTaskCompletions(t, message);
      } else if (message.role === 'custom') {
         showCustomMessage(t, message);
      }
   }
}

/** A running `!command` block; its output streams in through `bash_execution_update`. */
export function shellBlock(command: string, hidden: boolean, now: number): Extract<Block, { kind: 'tool' }> {
   const id = freshId('sh');
   return { kind: 'tool', id, name: 'bash', args: { command }, status: 'running', output: '', at: now, shell: hidden ? 'hidden' : 'shared', shellId: `omo-tsp-${id}` };
}

/** Settles a `!command` block from omo's `BashResult` (the `bash` response, or a persisted `bashExecution`). */
export function finishShell(block: Extract<Block, { kind: 'tool' }>, result: unknown, now?: number): void {
   const r = record(result);
   const output = str(r.output);
   if (output !== undefined) block.output = output.slice(-MAX_OUTPUT);
   if (r.truncated === true && str(r.fullOutputPath)) block.output += `\n[output truncated; full output: ${str(r.fullOutputPath)}]`;
   block.status = r.cancelled === true ? 'cancelled' : typeof r.exitCode === 'number' && r.exitCode !== 0 ? 'error' : 'done';
   if (typeof r.exitCode === 'number' && r.exitCode !== 0) block.output += `\n[exit ${r.exitCode}]`;
   if (now !== undefined && block.at !== undefined) block.took = Math.max(0, now - block.at);
}
