/**
 * The work that runs beside the conversation, subagents and background jobs, as Tern's omp fleet surfaces: the
 * tray of cards over the composer (`omp.tray`), the job lines under the activity row (`omp.hud.jobs`) and the Work
 * Tape overlay (`omp.overlay.tape`). Tern lays them out and owns their keys; omo-tsp sends the data.
 */
import { node, type Node } from '@stencil-hq/tern';
import { compact } from './format.ts';
import { notice, type AgentRun, type BackgroundJob, type Block, type Transcript } from './transcript.ts';

export interface TrayState {
   /** Settled cards the person dismissed, by ref. */
   dismissed: Set<string>;
   /** The card whose closer look shows. */
   peek?: string;
   /** Bumped to move the keyboard into the cards, as ←← does; the first value is no request. */
   focus: number;
   /** The Work Tape shows. */
   tape: boolean;
}

export type FleetStatus = 'failed' | 'running' | 'done' | 'stopped';

/** One tray card: a subagent or a background job. */
export interface FleetItem {
   ref: string;
   item: 'agent' | 'job';
   status: FleetStatus;
   name: string;
   doing: string;
   /** Epoch ms it started and, once settled, ended. */
   start?: number;
   end?: number;
   model?: string;
   stats?: string;
   tools?: number;
   why?: string;
   /** What the closer look shows: the subagent's prompt, the job's command. */
   task?: string;
   /** Its latest line: what a running subagent does, what a finished one answered. */
   tail?: string;
   /** The transcript block that started it, for Open. */
   blockId?: string;
   job?: 'bash' | 'eval';
   /** A job's widget: its stage, blocks and output lines. */
   widget?: Pick<BackgroundJob, 'stage' | 'blocks' | 'lines'>;
}

/** The ref of the one tray card that stands for every finished subagent. */
export const DONE_REF = 'done';

/** The action a tray or Tape button names: Tern splits `act=value` into `act` and `value`; older callers pass both in `act`. */
export function fleetAction(act: string, value: unknown): { name: string; ref: string } {
   const split = act.indexOf('=');
   const name = split < 0 ? act : act.slice(0, split);
   const ref = split < 0 ? (typeof value === 'string' ? value : '') : act.slice(split + 1);
   return { name, ref };
}

export const TRAY_ID = 'dock.tray';
export const TAPE_ID = 'layer.tape.tape';
const JOB_LINES = 3;

const AGENT_STATUS: Record<AgentRun['status'], FleetStatus> = { failed: 'failed', running: 'running', done: 'done', aborted: 'stopped' };
const ORDER: FleetStatus[] = ['failed', 'running', 'done', 'stopped'];
const TONE: Record<FleetStatus, string> = { failed: 'error', running: 'accent', done: 'success', stopped: 'muted' };
const SPAN_STATE: Record<FleetStatus, string> = { failed: 'err', running: 'run', done: 'ok', stopped: 'ok' };

function agentItem(run: AgentRun, tool: Extract<Block, { kind: 'tool' }>): FleetItem {
   const status = AGENT_STATUS[run.status];
   const stats = [run.tokens !== undefined ? `${compact(run.tokens)} tok` : undefined, run.turns !== undefined ? `${run.turns} req` : undefined].filter(Boolean).join(' · ');
   const end = status === 'running' || tool.at === undefined ? undefined : tool.at + (run.took ?? tool.took ?? 0);
   return {
      ref: run.taskId,
      item: 'agent',
      status,
      name: run.name ?? run.category ?? 'task',
      doing: (status === 'running' && run.activity) || run.summary,
      ...(tool.at !== undefined ? { start: tool.at } : {}),
      ...(end !== undefined ? { end } : {}),
      ...(run.model ? { model: run.model } : {}),
      ...(stats ? { stats } : {}),
      ...(run.tools !== undefined ? { tools: run.tools } : {}),
      ...(status === 'failed' && run.result ? { why: run.result.split('\n')[0] ?? '' } : {}),
      task: run.prompt ?? run.summary,
      ...((status === 'running' ? run.activity : run.result) ? { tail: status === 'running' ? run.activity : run.result } : {}),
      blockId: tool.id,
   };
}

/** Every subagent and background job, most urgent first; a dismissed settled one is left out. */
export function fleetItems(t: Transcript, dismissed: Set<string>): FleetItem[] {
   const agents = t.blocks.flatMap(block => (block.kind === 'tool' && block.agents ? block.agents.map(run => agentItem(run, block)) : []));
   const jobs = [...t.jobs.values()].map(
      (job): FleetItem => ({
         ref: job.id,
         item: 'job',
         status: job.status,
         name: job.kind === 'eval' ? 'eval' : 'shell',
         doing: job.headline ?? job.title,
         ...(job.startedAt ? { start: job.startedAt } : {}),
         ...(job.endedAt ? { end: job.endedAt } : {}),
         task: job.title,
         job: job.kind,
         ...(job.stage || job.blocks || job.lines ? { widget: { stage: job.stage, blocks: job.blocks, lines: job.lines } } : {}),
      })
   );
   // A task id is one card: a replayed or restored run with the same id replaces the older one (newest start wins).
   const latest = new Map<string, FleetItem>();
   for (const item of [...agents, ...jobs]) {
      const previous = latest.get(item.ref);
      if (!previous || (item.start ?? 0) >= (previous.start ?? 0)) latest.set(item.ref, item);
   }
   return [...latest.values()]
      .filter(item => item.status === 'running' || !dismissed.has(item.ref))
      .sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status));
}

function time(item: FleetItem, now: number, role: string): Node {
   const ms = item.start === undefined ? 0 : Math.max(0, (item.end ?? now) - item.start);
   return node('elapsed', { key: 'time', role, age: ms, ...(item.status === 'running' ? {} : { stopped: ms }), format: 'short' });
}

function card(item: FleetItem, now: number): Node {
   const live = item.status === 'running';
   return node('col', { key: `c-${item.ref}`, role: 'omp.tray.card', item: item.item, ref: item.ref, status: item.status, tone: TONE[item.status], aria: `${item.name}: ${item.doing}, ${item.status}` }, [
      node('row', { key: 'head', role: 'omp.tray.head', gap: 'xs', align: 'center' }, [
         node('row', { key: 'dot', role: 'omp.tray.dot', tone: TONE[item.status] }),
         node('text', { key: 'name', role: 'omp.tray.name', text: item.name, wrap: 'none' }),
         node('text', { key: 'id', role: 'omp.tray.id', text: item.ref, wrap: 'none' }),
         time(item, now, 'omp.tray.time'),
         ...(item.tools !== undefined
            ? [node('row', { key: 'tools', role: 'omp.tray.tools', gap: 'xs', align: 'center' }, [node('text', { key: 'n', spans: [{ t: '/', s: 'dim' }, { t: String(item.tools) }] }), node('icon', { key: 'gear', name: 'gear' })])]
            : []),
      ]),
      node('text', { key: 'doing', role: 'omp.tray.doing', text: item.doing, wrap: 'none' }),
      ...(item.model || item.stats
         ? [
              node('row', { key: 'meta', role: 'omp.tray.meta', gap: 'sm' }, [
                 ...(item.model ? [node('text', { key: 'model', role: 'omp.tray.model', text: item.model, wrap: 'none' })] : []),
                 ...(item.stats ? [node('text', { key: 'stats', role: 'omp.tray.stats', text: item.stats, wrap: 'none' })] : []),
              ]),
           ]
         : []),
      ...(item.why ? [node('text', { key: 'why', role: 'omp.tray.why', text: item.why, wrap: 'none' })] : []),
      node('row', { key: 'acts', role: 'omp.tray.acts', gap: 'xs' }, [
         ...(item.blockId ? [node('button', { key: 'thread', text: live ? 'Log' : 'Result', variant: 'quiet', actions: { click: `tray.thread=${item.ref}` } })] : []),
         ...(item.item === 'job' ? [node('button', { key: 'thread', text: 'Output', variant: 'quiet', actions: { click: `tray.thread=${item.ref}` } })] : []),
         ...(live ? [node('button', { key: 'kill', text: item.item === 'agent' ? 'Stop' : 'Cancel', variant: 'quiet', actions: { click: `tray.kill=${item.ref}` } })] : []),
      ]),
   ]);
}

const text = (value: unknown): string | undefined => (typeof value === 'string' && value ? value : typeof value === 'number' ? String(value) : undefined);

/** A chart series from a spark or bars block: `values` of numbers or `{ value, label }`. */
function series(block: Record<string, unknown>): { value: number; label?: string }[] {
   const values = Array.isArray(block.values) ? block.values : Array.isArray(block.points) ? block.points : [];
   return values.flatMap(v => {
      if (typeof v === 'number') return [{ value: v }];
      const entry = typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {};
      return typeof entry.value === 'number' ? [{ value: entry.value, ...(text(entry.label) ? { label: text(entry.label) } : {}) }] : [];
   });
}

/** One job widget block as a Tern node; a block without what its kind needs draws as its label and text. */
function jobBlock(block: Record<string, unknown>, key: string): Node | undefined {
   const label = text(block.label);
   const value = text(block.text) ?? text(block.value);
   if (block.kind === 'meter' && typeof block.value === 'number')
      return node('meter', { key, role: 'omp.tray.meter', style: 'bar', value: Math.max(0, Math.min(1, block.value)), ...(label ? { title: label } : {}), ...(text(block.text) ? { label: text(block.text) } : {}) });
   if ((block.kind === 'spark' || block.kind === 'bars') && series(block).length)
      return node('chart', { key, role: block.kind === 'spark' ? 'omp.hud.spark' : 'omp.tray.bars', kind: block.kind, series: series(block), ...(label ? { title: label } : {}) });
   if (block.kind === 'grid' && Array.isArray(block.cells))
      return node('col', { key, role: 'omp.tray.grid' }, block.cells.flatMap((cell, i) => {
         const c = typeof cell === 'object' && cell !== null ? (cell as Record<string, unknown>) : {};
         const line = [text(c.label), text(c.text) ?? text(c.value)].filter(Boolean).join(' ');
         return line ? [node('text', { key: `g${i}`, text: line, wrap: 'none' })] : [];
      }));
   const line = [label, value].filter(Boolean).join(' ');
   return line ? node('text', { key, role: block.kind === 'stat' ? 'omp.tray.stat' : 'omp.tray.text', text: line, wrap: 'word' }) : undefined;
}

/** A job's widget in its closer look: the stage, the blocks, then its output as `omp.tray.out`. */
function jobWidget(item: FleetItem): Node[] {
   const widget = item.widget;
   if (!widget) return [];
   const blocks = (widget.blocks ?? []).flatMap((block, i) => jobBlock(block, `b${i}`) ?? []);
   return [
      ...(widget.stage ? [node('text', { key: 'stage', role: 'omp.tray.stage', text: widget.stage, wrap: 'none' })] : []),
      ...(blocks.length ? [node('col', { key: 'widget', role: 'omp.tray.widget', gap: 'xs' }, blocks)] : []),
      ...(widget.lines?.length ? [node('ansi', { key: 'out', role: 'omp.tray.out', follow: true, text: widget.lines.join('\n') })] : []),
   ];
}

/** The done card's closer look: one row per finished item, each opening it. */
function donePeek(done: FleetItem[], now: number): Node {
   return node('col', { key: 'peek', role: 'omp.tray.peek', ref: DONE_REF, gap: 'xs' }, [
      node('row', { key: 'head', role: 'omp.tray.peek.head', gap: 'sm', align: 'center' }, [
         node('row', { key: 'dot', role: 'omp.tray.dot', tone: TONE.done }),
         node('text', { key: 'name', role: 'omp.tray.name', text: 'Done', wrap: 'none' }),
         node('text', { key: 'meta', role: 'omp.tray.peek.meta', text: `${done.length} finished`, wrap: 'none' }),
      ]),
      node(
         'col',
         { key: 'done', role: 'omp.tray.done' },
         done.map(item =>
            node('row', { key: `d-${item.ref}`, role: 'omp.tray.done.item', ref: item.ref, status: item.status, gap: 'xs', align: 'center', actions: { click: `tray.open=${item.ref}` } }, [
               node('row', { key: 'dot', role: 'omp.tray.dot', tone: TONE[item.status] }),
               node('text', { key: 'name', role: 'omp.tray.name', text: item.name, wrap: 'none' }),
               node('text', { key: 'line', role: 'omp.tray.line', text: item.doing, wrap: 'none' }),
               node('row', { key: 'meta', role: 'omp.tray.meta', gap: 'xs' }, [
                  ...(item.model ? [node('text', { key: 'model', text: item.model, wrap: 'none' })] : []),
                  time(item, now, 'omp.tray.time'),
               ]),
            ])
         )
      ),
   ]);
}

/** The done card: every finished item as one card counting them. */
function doneCard(done: FleetItem[], now: number): Node {
   const starts = done.flatMap(item => (item.start === undefined ? [] : [item.start]));
   const ends = done.flatMap(item => (item.end === undefined ? [] : [item.end]));
   const span: FleetItem = { ref: DONE_REF, item: 'agent', status: 'done', name: 'Done', doing: '', ...(starts.length ? { start: Math.min(...starts) } : {}), ...(ends.length ? { end: Math.max(...ends) } : {}) };
   const doing = done.length === 1 ? `${done[0]?.name}: ${done[0]?.doing}` : `${done.length} finished: ${done.map(item => item.name).join(', ')}`;
   return node('col', { key: `c-${DONE_REF}`, role: 'omp.tray.card', item: 'done', ref: DONE_REF, status: 'done', count: done.length, tone: TONE.done, aria: `${done.length} finished` }, [
      node('row', { key: 'head', role: 'omp.tray.head', gap: 'xs', align: 'center' }, [
         node('row', { key: 'dot', role: 'omp.tray.dot', tone: TONE.done }),
         node('text', { key: 'name', role: 'omp.tray.name', text: 'Done', wrap: 'none' }),
         node('text', { key: 'id', role: 'omp.tray.id', text: String(done.length), wrap: 'none' }),
         time(span, now, 'omp.tray.time'),
      ]),
      node('text', { key: 'doing', role: 'omp.tray.doing', text: doing, wrap: 'none' }),
   ]);
}

function peek(item: FleetItem, now: number): Node {
   return node('col', { key: 'peek', role: 'omp.tray.peek', ref: item.ref, gap: 'xs' }, [
      node('row', { key: 'head', role: 'omp.tray.peek.head', gap: 'sm', align: 'center' }, [
         node('row', { key: 'dot', role: 'omp.tray.dot', tone: TONE[item.status] }),
         node('text', { key: 'name', role: 'omp.tray.name', text: item.name, wrap: 'none' }),
         node('text', { key: 'meta', role: 'omp.tray.peek.meta', text: [item.model, item.status].filter(Boolean).join(' · '), wrap: 'none' }),
         time(item, now, 'omp.tray.time'),
      ]),
      ...(item.task ? [node('md', { key: 'task', role: 'omp.tray.peek.task', text: item.task })] : []),
      ...jobWidget(item),
      ...(item.tail
         ? [node('col', { key: 'tail', role: 'omp.tray.tail' }, [node('text', { key: 'ev', role: 'omp.tray.ev', state: SPAN_STATE[item.status], text: item.tail, wrap: 'word' })])]
         : []),
   ]);
}

/** Finished subagents, which Tern's done card stands for; a finished job keeps its own card, so its output stays reachable. */
const finishedAgent = (item: FleetItem): boolean => item.item === 'agent' && item.status === 'done';

/**
 * omp's tray: a card per item over the composer, finished subagents grouped into one done card; hidden while there
 * are none, quiet while nothing is live.
 */
export function trayNode(t: Transcript, items: FleetItem[], tray: TrayState, now: number): Node {
   const done = items.filter(finishedAgent);
   const open = items.filter(item => !finishedAgent(item));
   const peeked = open.find(item => item.ref === tray.peek);
   const peekDone = tray.peek === DONE_REF && done.length > 0;
   const cards = open.map(item => card(item, now));
   // The done card sits where the finished agents ranked: after the running and failed, before finished jobs and the stopped.
   if (done.length) {
      const at = open.findIndex(item => item.status === 'done' || item.status === 'stopped');
      cards.splice(at < 0 ? cards.length : at, 0, doneCard(done, now));
   }
   return node(
      'col',
      {
         key: 'tray',
         role: 'omp.tray',
         main: t.working ? 'working' : t.dialogs.length ? 'waiting' : 'idle',
         quiet: !items.some(item => item.status === 'running' || item.status === 'failed'),
         focus: tray.focus,
         ...(items.length ? {} : { hidden: true }),
         ...(peeked ? { peek: peeked.ref } : peekDone ? { peek: DONE_REF } : {}),
      },
      [...cards, ...(peeked ? [peek(peeked, now)] : peekDone ? [donePeek(done, now)] : [])]
   );
}

/** What a tray or Tape action may do beyond the tray state. */
export interface TrayHost {
   tray: TrayState;
   transcript: Transcript;
   /** Shows an item: a subagent's transcript row, a job's closer look. */
   show(ref: string): void;
   stop(ref: string): void;
   openAgents(): void;
}

/**
 * A tray or Tape action: `act` on the tray or tape node with the item's ref as `value`, or `act=ref` from a card's
 * own button. The done card's ref opens its list instead of an item.
 */
export function trayAction(host: TrayHost, act: string, value: unknown): void {
   const { tray, transcript } = host;
   const { name, ref } = fleetAction(act, value);
   const all = (): FleetItem[] => fleetItems(transcript, new Set());
   switch (name) {
      case 'tray.peek':
         tray.peek = ref || undefined;
         return;
      case 'tray.open':
      case 'tray.thread':
         tray.tape = false;
         if (ref === DONE_REF) {
            tray.peek = DONE_REF;
            tray.focus++;
         } else host.show(ref);
         return;
      case 'tray.stop':
      case 'tray.kill':
         host.stop(ref);
         return;
      case 'tray.dismiss': {
         const settled = ref === DONE_REF ? all().filter(finishedAgent) : all().filter(item => item.ref === ref && item.status !== 'running');
         for (const item of settled) tray.dismissed.add(item.ref);
         if (tray.peek === ref) tray.peek = undefined;
         return;
      }
      case 'tray.retry': {
         // omo's rpc has no command to run a finished task or job again (nor to read or kill one shell alone).
         const item = all().find(i => i.ref === ref);
         if (item?.status === 'failed')
            notice(transcript, `omo has no command to retry ${item.name} (${ref}) from here; ask omo to run it again.`, 'warning');
         return;
      }
      case 'fleet.tape':
         tray.tape = ref === 'on';
         return;
      case 'agents.open':
         host.openAgents();
         return;
   }
}

/** The running background jobs as Tern's job tree under the activity row; undefined when none runs. */
export function jobsNode(t: Transcript, now: number): Node | undefined {
   const running = [...t.jobs.values()].filter(job => job.status === 'running');
   if (!running.length) return undefined;
   const shown = running.slice(0, JOB_LINES);
   return node('col', { key: 'jobs', role: 'omp.hud.jobs' }, [
      ...shown.map(job =>
         node('row', { key: `j-${job.id}`, role: 'omp.hud.job', align: 'center', gap: 'xs' }, [
            node('row', { key: 'hook', role: 'omp.hud.job.hook' }),
            node('row', { key: 'dot', role: 'omp.hud.job.dot' }),
            node('text', { key: 'name', role: 'omp.hud.job.name', text: job.title, wrap: 'none' }),
            ...(job.headline ? [node('text', { key: 'tail', role: 'omp.hud.job.tail', text: job.headline, wrap: 'none' })] : []),
            node('elapsed', { key: 'time', role: 'omp.hud.job.time', age: job.startedAt ? Math.max(0, now - job.startedAt) : 0, format: 'short' }),
         ])
      ),
      ...(running.length > shown.length ? [node('text', { key: 'more', role: 'omp.hud.job.more', text: `+${running.length - shown.length} more` })] : []),
   ]);
}

/** The Work Tape: one lane per tray item over time, in a full-size overlay Tern draws the axis and cursor of. */
export function tapeNode(items: FleetItem[], now: number): Node {
   const starts = items.flatMap(item => (item.start === undefined ? [] : [item.start]));
   const start = starts.length ? Math.min(...starts) : now;
   return node('overlay', { key: 'tape', role: 'omp.overlay.tape', size: 'full', modal: true }, [
      node(
         'col',
         { key: 'tape', role: 'omp.tape', start, now, follow: true },
         items.map(item =>
            node('col', { key: `l-${item.ref}`, role: 'omp.tape.lane', ref: item.ref, name: item.name, kind: item.item, status: item.status, ...(item.model ? { meta: item.model } : {}) }, [
               node('row', {
                  key: 'span',
                  role: 'omp.tape.span',
                  t0: item.start ?? start,
                  ...(item.status === 'running' ? {} : { t1: item.end ?? item.start ?? start }),
                  state: SPAN_STATE[item.status],
                  label: item.doing,
                  target: { kind: item.item, value: item.ref },
               }),
            ])
         )
      ),
   ]);
}
