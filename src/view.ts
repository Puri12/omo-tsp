/**
 * The transcript and composer as Tern nodes, in omp's role vocabulary (`omp.user`, `omp.assistant`,
 * `omp.tool.<name>`, `omp.editor`, `omp.composer.*`, `omp.run`, …): Tern ships omp's stylesheets for those
 * roles, so omo draws with omp's look without a stylesheet of its own. The shapes follow oh-my-pi's
 * `coding-agent/src/ui` (MIT).
 */
import { node, type Node } from '@stencil-hq/tern';
import { editDiffHunks, unifiedDiffHunks } from './diff.ts';
import { pickerNode, type Picker } from './picker.ts';
import { currentQuestion, shownAnswers, type QuestionDialog } from './questions.ts';
import { toolTodo, type AgentRun, type Block, type Dialog, type MessageImage, type TodoPhase, type Transcript, type TurnUsage } from './transcript.ts';

export interface Draft {
   text: string;
   cursor: number;
   images: MessageImage[];
}

export interface ViewState {
   transcript: Transcript;
   draft: Draft;
   ready: boolean;
   now: number;
   cwd: string;
   picker?: Picker;
   /** The queued input whose text the composer is editing; Enter replaces it in place. */
   editingQueued?: string;
   /** The blob id of an image sent to Tern (`session.blob`), for thumbnails. */
   blobOf(image: MessageImage): string;
   /** Tern's subagent tray, when Tern has the `tray` feature. */
   tray?: TrayState;
}

export interface TrayState {
   /** Settled cards the person dismissed, by task id. */
   dismissed: Set<string>;
   /** The card whose closer look shows. */
   peek?: string;
}

export const COMPOSER_ID = 'dock.composer.line.input';
export const DIALOG_ID = 'dock.composer.dialog';
export const DIALOG_EDITOR_ID = 'dock.composer.dialog.ed';
export const MODEL_CHIP_ACTION = 'model';
export const SUBMIT_ACTION = 'submit';
export const INTERRUPT_ACTION = 'interrupt';
export const ATTACHMENT_PREFIX = 'dock.composer.attachments.img';
export const DEQUEUE_ACTION_PREFIX = 'dequeue:';
export const EDIT_QUEUED_ACTION_PREFIX = 'edit-queued:';
export const DISMISS_ACTION = 'dismiss';
export const TRAY_ID = 'dock.tray';

/** The id of the Other field of question `questionId` in a question dialog. */
export const questionInputId = (questionId: string): string => `${DIALOG_ID}.${questionId}.other`;

type Tool = Extract<Block, { kind: 'tool' }>;
type Reply = Extract<Block, { kind: 'reply' }>;
type TargetKind = 'command' | 'path' | 'pattern' | 'query' | 'text';

interface ToolLook {
   title: string;
   target?: string;
   targetKind?: TargetKind;
   href?: string;
   meta?: string[];
   body: Node[];
   preview?: 'children' | 'none' | { lines: number };
   open?: boolean;
}

const RUN_INPUT_PREVIEW_LINES = 6;
const OUTPUT_PREVIEW_LINES = 10;

const str = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined);
const record = (value: unknown): Record<string, unknown> =>
   typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
const capitalize = (name: string): string => name.charAt(0).toUpperCase() + name.slice(1).replaceAll('_', ' ');

function relative(path: string | undefined, cwd: string): string | undefined {
   return path?.startsWith(`${cwd}/`) ? path.slice(cwd.length + 1) : path;
}

function compact(n: number): string {
   if (n >= 1_000_000) return `${Number((n / 1_000_000).toFixed(1))}M`;
   if (n >= 1_000) return `${Math.round(n / 1_000)}K`;
   return String(n);
}

function duration(ms: number): string {
   if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
   const minutes = Math.floor(ms / 60_000);
   return `${minutes}m ${Math.round((ms % 60_000) / 1000)}s`;
}

const dollars = (cost: number): string => (cost < 0.005 ? '<$0.01' : `$${cost.toFixed(2)}`);

function checklist(phases: TodoPhase[], mode: 'full' | 'hud', extra: Record<string, unknown> = {}): Node {
   return node('checklist', {
      ...extra,
      mode,
      phases: phases.map((phase, p) => ({
         id: `ph${p}`,
         title: phases.length > 1 || phase.name ? phase.name : undefined,
         items: phase.items.map((item, i) => ({ id: `ph${p}.${i}`, text: item.text, status: item.status })),
      })),
   });
}

const RUN_STATE: Record<Tool['status'], { word: string; tone: string }> = {
   pending: { word: 'Running', tone: 'pending' },
   running: { word: 'Running', tone: 'pending' },
   done: { word: 'Done', tone: 'success' },
   error: { word: 'Failed', tone: 'error' },
   cancelled: { word: 'Cancelled', tone: 'muted' },
};

/** One command or cell as omp's run box: the source, its output, and a foot naming the state and run time. */
function runBox(block: Tool, kind: 'bash' | 'eval', source: string, lang: string, now: number): Node {
   const state = RUN_STATE[block.status];
   const live = block.status === 'running' || block.status === 'pending';
   const ms = block.took ?? (block.at !== undefined ? now - block.at : undefined);
   return node('col', { key: 'run', role: 'omp.run', gap: 'none', ...(block.status === 'error' ? { tone: 'error' } : {}) }, [
      node('code', {
         key: 'input',
         role: kind === 'bash' ? 'omp.tool.bash.command' : 'omp.tool.eval.input',
         lang,
         wrap: true,
         preview: { lines: RUN_INPUT_PREVIEW_LINES },
         text: source.trimEnd(),
      }),
      ...(block.output
         ? [
              node('ansi', {
                 key: 'output',
                 role: kind === 'bash' ? 'omp.tool.bash.output' : 'omp.tool.eval.output',
                 follow: true,
                 preview: { lines: OUTPUT_PREVIEW_LINES },
                 text: block.output,
              }),
           ]
         : []),
      node('row', { key: 'foot', role: 'omp.run.foot', gap: 'sm', align: 'center' }, [
         node('text', { key: 'state', role: 'omp.run.state', spans: [{ t: state.word }], tone: state.tone }),
         ...(ms !== undefined
            ? [node('elapsed', { key: 'time', role: 'omp.run.time', age: ms, ...(live ? {} : { stopped: ms }), format: 'short' })]
            : []),
      ]),
   ]);
}

const outputBody = (block: Tool): Node[] =>
   block.output ? [node('ansi', { key: 'out', follow: true, preview: { lines: OUTPUT_PREVIEW_LINES }, text: block.output })] : [];

function editLook(block: Tool, cwd: string): ToolLook {
   const path = relative(str(block.args.path) ?? str(block.args.file_path), cwd);
   const details = record(block.details);
   const diff = block.status === 'done' ? str(details.diff) : undefined;
   const patch = block.status === 'done' ? str(details.patch) : undefined;
   const hunks = diff ? editDiffHunks(diff) : patch ? unifiedDiffHunks(patch) : [];
   if (!hunks.length) return { title: 'Edit', target: path, targetKind: 'path', body: [] };
   const lines = hunks.flatMap(hunk => hunk.lines);
   const added = lines.filter(line => line.startsWith('+')).length;
   const removed = lines.filter(line => line.startsWith('-')).length;
   return {
      title: 'Edit',
      target: path && `${path}:${hunks[0]?.newStart ?? 1}`,
      targetKind: 'path',
      meta: [`+${added} −${removed}`],
      body: [node('diff', { key: 'diff', role: 'omp.tool.edit.diff', hunks, path })],
      preview: 'children',
      open: true,
   };
}

function toolLook(block: Tool, now: number, cwd: string): ToolLook {
   const args = block.args;
   const path = relative(str(args.path) ?? str(args.file_path), cwd);
   switch (block.name) {
      case 'bash':
         return {
            title: block.shell === 'hidden' ? 'Shell (not sent to omo)' : block.shell ? 'Shell' : 'Bash',
            body: [runBox(block, 'bash', str(args.command) ?? '', 'bash', now)],
            preview: 'children',
         };
      case 'eval':
         return {
            title: 'Eval',
            target: str(args.summary),
            targetKind: 'text',
            body: [runBox(block, 'eval', str(args.code) ?? '', str(args.language) ?? 'js', now)],
            preview: 'children',
         };
      case 'read':
         return { title: 'Read', target: path, targetKind: 'path', body: outputBody(block), preview: 'children' };
      case 'edit':
         return editLook(block, cwd);
      case 'write': {
         const content = str(args.content) ?? '';
         return {
            title: 'Write',
            target: path,
            targetKind: 'path',
            meta: content ? [`+${content.split('\n').length}`] : undefined,
            body: content ? [node('code', { key: 'code', text: content, path: str(args.path), preview: { lines: OUTPUT_PREVIEW_LINES } })] : [],
            preview: 'children',
         };
      }
      case 'grep':
      case 'glob':
      case 'find':
         return { title: capitalize(block.name), target: str(args.pattern), targetKind: 'pattern', body: outputBody(block), preview: 'children' };
      case 'ls':
         return { title: 'Ls', target: path ?? '.', targetKind: 'path', body: outputBody(block), preview: 'children' };
      case 'web_search':
      case 'websearch':
         return { title: 'Web search', target: str(args.query), targetKind: 'query', body: outputBody(block), preview: 'children' };
      case 'webfetch':
      case 'web_fetch':
         return { title: 'Fetch', target: str(args.url), targetKind: 'text', href: str(args.url), body: outputBody(block), preview: 'children' };
      case 'todo': {
         const todo = toolTodo(block.details);
         const items = (todo ?? []).flatMap(phase => phase.items);
         const closed = items.filter(item => item.status === 'done' || item.status === 'dropped').length;
         return {
            title: 'Todo',
            target: items.length ? `${closed}/${items.length}` : str(args.op),
            targetKind: 'text',
            body: todo ? [checklist(todo, 'full', { key: 'todo' })] : [],
            preview: 'none',
            open: true,
         };
      }
      case 'task_output':
      case 'task_send':
      case 'task_cancel': {
         const message = block.name === 'task_send' ? str(args.message) : undefined;
         return {
            title: TASK_OP_TITLE[block.name] ?? capitalize(block.name),
            target: block.aboutAgent ?? str(args.to) ?? str(args.task_id) ?? str(args.name),
            targetKind: 'text',
            body: message ? [node('md', { key: 'message', text: message }), ...outputBody(block)] : outputBody(block),
            preview: 'children',
         };
      }
      default: {
         const first = Object.values(args).find(v => typeof v === 'string' && v !== '');
         return {
            title: capitalize(block.name),
            target: typeof first === 'string' ? first.split('\n')[0] : undefined,
            targetKind: 'text',
            body: outputBody(block),
            preview: 'children',
         };
      }
   }
}

const TASK_OP_TITLE: Record<string, string> = { task_output: 'Subagent status', task_send: 'Message to subagent', task_cancel: 'Cancel subagent' };

const ICON_NAME: Record<string, string> = { web_search: 'web', websearch: 'web', webfetch: 'fetch', web_fetch: 'fetch' };

function agentNode(block: Tool, agent: AgentRun, key: string, now: number): Node {
   const running = agent.status === 'running';
   const prompt = agent.prompt ?? str(block.args.prompt);
   return node(
      'agent',
      {
         key,
         role: 'omp.agent',
         name: agent.category ?? 'task',
         task: agent.summary,
         status: agent.status,
         ...(agent.model ? { model: agent.model } : {}),
         stats: {
            ...(agent.tools !== undefined ? { tools: agent.tools } : {}),
            ...(agent.tokens !== undefined ? { tokens: agent.tokens } : {}),
            ...(running && block.at !== undefined ? { age: now - block.at } : {}),
            ...(agent.took !== undefined ? { took: agent.took } : {}),
            ...(agent.turns !== undefined ? { requests: agent.turns } : {}),
         },
         ...(running && agent.activity ? { tool: { name: agent.lastTool ?? 'task', intent: agent.activity } } : {}),
         collapsible: true,
         collapsed: true,
         ...(prompt ? { hovercard: node('md', { text: prompt }) } : {}),
      },
      agent.result ? [node('md', { key: 'result', role: 'omp.task.output', text: agent.result })] : []
   );
}

/** Tern mounts an SVG blob up to this size as real SVG elements. */
const MAX_SVG_BYTES = 256 * 1024;

/** The pictures a tool card shows: images its result carried (a Read of a PNG), or the SVG a Write wrote. */
function toolPictures(block: Tool): MessageImage[] {
   const content = str(block.args.content);
   const path = str(block.args.path) ?? str(block.args.file_path) ?? '';
   const svg =
      block.name === 'write' && block.status === 'done' && content && /\.svg$/i.test(path) && Buffer.byteLength(content) <= MAX_SVG_BYTES
         ? [{ data: Buffer.from(content).toString('base64'), mimeType: 'image/svg+xml' }]
         : [];
   return [...svg, ...(block.images ?? [])];
}

function toolNode(block: Tool, now: number, cwd: string, blobOf: ViewState['blobOf']): Node {
   const [only, ...more] = block.agents ?? [];
   if (only && !more.length) return agentNode(block, only, block.id, now);
   if (only) return node('col', { key: block.id, gap: 'xs' }, [only, ...more].map(run => agentNode(block, run, run.taskId, now)));
   const live = block.status === 'running' || block.status === 'pending';
   const look = toolLook(block, now, cwd);
   const pictures = toolPictures(block).map((image, i) =>
      node('image', { key: `img${i}`, role: 'omp.tool.image', blob: blobOf(image), alt: `image ${i + 1}`, max: { w: '60ch', h: '20lines' }, actions: { click: 'zoom' } })
   );
   const body =
      block.status === 'error' && block.output && !['bash', 'eval'].includes(block.name)
         ? [node('text', { key: 'err', role: 'omp.tool.error', spans: [{ t: block.output, s: 'error' }], wrap: 'word' })]
         : [...pictures, ...look.body];
   const collapsible = body.length > 0;
   return node(
      'tool',
      {
         key: block.id,
         role: `omp.tool.${block.name}`,
         name: ICON_NAME[block.name] ?? block.name,
         title: look.title,
         ...(look.target ? { target: look.target, targetKind: look.targetKind ?? 'text' } : {}),
         ...(look.href ? { href: look.href } : {}),
         ...(look.meta ? { meta: look.meta } : {}),
         status: block.status,
         frame: 'inline',
         ...(block.status === 'error' ? { tone: 'error' } : {}),
         ...(block.at !== undefined ? { at: block.at } : {}),
         ...(live && block.at !== undefined ? { age: now - block.at } : {}),
         ...(block.took !== undefined ? { took: block.took } : {}),
         ...(block.name === 'edit' || block.name === 'write' ? { access: 'write' } : block.name === 'bash' ? { access: 'execute' } : {}),
         ...(collapsible
            ? { collapsible, collapsed: !(live || look.open || block.status === 'error'), ...(look.preview ? { preview: look.preview } : {}) }
            : {}),
      },
      body
   );
}

function turnUsageText(usage: TurnUsage): string {
   const parts = [duration(usage.elapsedMs), `${compact(usage.input + usage.output)} tok`];
   if (usage.cost > 0) parts.push(dollars(usage.cost));
   return `${parts.join(' · ')} this turn`;
}

function thoughtNode(part: Extract<Reply['parts'][number], { type: 'thought' }>, key: string, now: number): Node {
   const head = part.live
      ? node('row', { key: 'head', gap: 'sm' }, [
           node('spinner', { key: 'spin', style: 'starburst', role: 'omp.thinking.spin' }),
           node('text', { key: 't', spans: [{ t: 'Thinking…', s: 'muted' }] }),
           node('elapsed', { key: 'age', age: now - part.at, format: 'short' }),
        ])
      : node('text', {
           key: 'head',
           spans: [{ t: part.took === undefined ? 'Thought' : `Thought for ${Math.max(1, Math.round(part.took / 1000))}s`, s: 'muted' }],
        });
   return node(
      'section',
      {
         key,
         role: part.live ? 'omp.thinking.live' : 'omp.thinking',
         chatPart: 'thought',
         live: part.live,
         // No `collapsed`: Tern opens or folds thoughts by its "Fold thinking" setting, as it does omp's.
         collapsible: true,
         ...(part.took !== undefined ? { took: Math.round(part.took) } : {}),
      },
      [head, node('md', { key: 'body', text: part.text, stream: part.live })]
   );
}

function replyNode(block: Reply, now: number): Node {
   const children = block.parts.map((part, i) =>
      part.type === 'thought' ? thoughtNode(part, `p${i}`, now) : node('md', { key: `p${i}`, text: part.text, stream: part.live })
   );
   if (block.error)
      children.push(node('text', { key: 'err', role: 'omp.error.message', spans: [{ t: block.error, s: 'error' }], wrap: 'word' }));
   if (block.usage)
      children.push(
         node('row', { key: 'turn-usage', role: 'omp.turn.usage', gap: 'xs', align: 'center' }, [
            node('text', { key: 'text', text: turnUsageText(block.usage) }),
         ])
      );
   return node('col', { key: block.id, role: 'omp.assistant', chatPart: 'reply', interrupted: block.interrupted, gap: 'sm' }, children);
}

const extension = (mimeType: string): string => mimeType.split('/')[1]?.replace('jpeg', 'jpg') ?? 'png';

function blockNode(block: Block, state: ViewState): Node {
   const { now, cwd } = state;
   switch (block.kind) {
      case 'prompt':
         return node('card', { key: block.id, role: 'omp.user', tone: 'user', chatPart: 'prompt' }, [
            ...(block.images.length
               ? [
                    node(
                       'row',
                       { key: 'images', role: 'omp.user.images', gap: 'sm', wrap: true, align: 'start' },
                       block.images.map((image, i) =>
                          node('image', { key: `i${i}`, blob: state.blobOf(image), alt: `#${i + 1}`, max: { w: '30ch', h: '10lines' }, actions: { click: 'zoom' } })
                       )
                    ),
                 ]
               : []),
            ...(block.text ? [node('md', { key: 't', text: block.text })] : []),
         ]);
      case 'reply':
         return replyNode(block, now);
      case 'tool':
         return toolNode(block, now, cwd, state.blobOf);
      case 'notice': {
         const text = node('text', { key: 't', text: block.text, wrap: 'word' });
         return node('row', { key: block.id, role: `omp.notice.${block.tone}`, tone: block.tone, chatPart: 'notice', gap: 'sm', align: 'start' }, [
            node('icon', { key: 'icon', name: block.tone, ...(block.tone === 'info' ? {} : { tone: block.tone }) }),
            block.detail
               ? node('col', { key: 'body', gap: 'xs' }, [
                    text,
                    node(
                       'section',
                       { key: 'detail', head: block.detail.head, collapsible: true, collapsed: true },
                       block.detail.lines.map((line, i) => node('text', { key: `l${i}`, text: line, wrap: 'word' }))
                    ),
                 ])
               : text,
         ]);
      }
   }
}

function welcome(version: string | undefined): Node {
   return node('card', { key: 'welcome', role: 'omp.welcome', chatPart: 'welcome' }, [
      node('row', { key: 'lockup', role: 'omp.welcome.lockup', align: 'center', gap: 'md' }, [
         node('col', { key: 'mark', role: 'omp.welcome.mark' }, [
            node('text', { key: 'wordmark', role: 'omp.welcome.wordmark', spans: [{ t: 'omo', s: 'strong' }], wrap: 'none' }),
            ...(version
               ? [node('text', { key: 'version', role: 'omp.welcome.version', spans: [{ t: `v${version}`, s: 'dim mono' }], wrap: 'none' })]
               : []),
         ]),
      ]),
      node('row', { key: 'tip', role: 'omp.welcome.tip', align: 'start', gap: 'sm' }, [
         node('icon', { key: 'icon', role: 'omp.welcome.tip-icon', name: 'lightbulb' }),
         node('text', {
            key: 'text',
            role: 'omp.welcome.tip-text',
            text: '/ lists commands, Ctrl+L switches the model, Esc interrupts, Ctrl+D quits.',
            wrap: 'word',
         }),
      ]),
   ]);
}

function questionNode(dialog: QuestionDialog): Node {
   const current = currentQuestion(dialog);
   const several = dialog.questions.length > 1;
   return node(
      'questions',
      {
         key: 'dialog',
         variant: several ? 'list' : 'inline',
         step: dialog.step,
         answers: shownAnswers(dialog),
         items: dialog.questions.map(q => ({
            id: q.id,
            prompt: q.question,
            ...(q.header && q.header !== q.question ? { description: q.header } : {}),
            multi: q.multiSelect,
            other: { placeholder: 'Or type an answer…' },
            choices: q.options.map(o => ({ value: o.label, label: o.label, ...(o.description ? { detail: o.description } : {}) })),
         })),
         submit: 'Answer',
         hint: `1–9 to pick${several ? ' · Tab / Shift+Tab to move' : ''} · or type an answer · Enter to ${several && dialog.step < dialog.questions.length - 1 ? 'go on' : 'answer'} · Esc to cancel`,
      },
      current ? [node('input', { key: `${current.id}.other`, text: dialog.text, cursor: dialog.cursor, placeholder: 'Or type an answer…' })] : []
   );
}

function dialogNode(dialog: Dialog): Node {
   const head = dialog.title || (dialog.method === 'confirm' ? 'Confirm' : 'omo asks');
   switch (dialog.method) {
      case 'question':
         return questionNode(dialog);
      case 'select':
         return node('questions', {
            key: 'dialog',
            variant: 'inline',
            step: 0,
            answers: { q: dialog.options[dialog.selected] ?? '' },
            items: [{ id: 'q', prompt: head, required: true, choices: dialog.options.map(option => ({ value: option, label: option })) }],
            hint: '1–9 or ↑↓ to pick · Enter to answer · Esc to cancel',
         });
      case 'confirm':
         return node('col', { key: 'dialog', gap: 'sm' }, [
            node('text', { key: 'head', spans: [{ t: head, s: 'strong' }] }),
            ...(dialog.message ? [node('md', { key: 'msg', text: dialog.message })] : []),
            node('row', { key: 'btns', gap: 'sm', composerPart: 'actions' }, [
               node('button', { key: 'yes', text: 'Yes', variant: 'primary', keys: ['enter'], actions: { click: 'yes' } }),
               node('button', { key: 'no', text: 'No', variant: 'quiet', keys: ['escape'], actions: { click: 'no' } }),
            ]),
         ]);
      case 'input':
      case 'editor':
         return node('col', { key: 'dialog', gap: 'sm' }, [
            node('text', { key: 'head', spans: [{ t: head, s: 'strong' }] }),
            node('editor', { key: 'ed', text: dialog.text, cursor: dialog.cursor, maxLines: 8 }),
            node('text', { key: 'keys', text: 'Enter to answer · Esc to cancel', tone: 'muted' }),
         ]);
      case 'unsupported':
         return node('col', { key: 'dialog', gap: 'sm' }, [
            node('text', { key: 'head', spans: [{ t: head, s: 'strong' }] }),
            ...(dialog.message ? [node('md', { key: 'msg', text: dialog.message })] : []),
            node('text', {
               key: 'why',
               text: `omo is waiting for an answer to a ${dialog.requested} request that omo-tsp cannot draw. Dismissing tells omo it was cancelled.`,
               tone: 'warning',
               wrap: 'word',
            }),
            node('row', { key: 'btns', gap: 'sm', composerPart: 'actions' }, [
               node('button', { key: 'dismiss', text: 'Dismiss', variant: 'primary', keys: ['enter'], actions: { click: DISMISS_ACTION } }),
            ]),
         ]);
   }
}

/** The dock's working row as omp draws it: spinner, elapsed time, label, and a Stop control. */
function workingRow(t: Transcript, now: number): Node {
   return node('row', { key: 'working', role: 'omp.working', chatPart: 'working', align: 'center', gap: 'sm' }, [
      node('spinner', { key: 'spinner', style: 'starburst', tone: 'accent' }),
      node('elapsed', { key: 'elapsed', age: t.turn ? Math.max(0, now - t.turn.start) : 0, format: 'short' }),
      node('text', { key: 'sep', role: 'omp.working.sep', text: '·' }),
      node('shimmer', { key: 'label', role: 'omp.working.label', spans: [{ t: 'Working' }] }),
      // omo reports a provider that has sent nothing for a while; it clears when bytes resume.
      ...(t.providerWait !== undefined
         ? [
              node('text', { key: 'wait-sep', role: 'omp.working.sep', text: '·' }),
              node('text', { key: 'wait', spans: [{ t: 'waiting for provider · ', s: 'muted' }] }),
              node('elapsed', { key: 'wait-age', age: Math.max(0, now - t.providerWait), format: 'short' }),
              node('text', { key: 'wait-unit', spans: [{ t: ' silent', s: 'muted' }] }),
           ]
         : []),
      node('row', { key: 'fill', grow: 1 }),
      node('row', { key: 'stop', role: 'omp.working.stop', gap: 'xs', align: 'center', title: 'Stop  esc', actions: { click: INTERRUPT_ACTION } }, [
         node('kbd', { key: 'key', keys: ['escape'] }),
         node('text', { key: 'verb', text: 'Stop' }),
      ]),
   ]);
}

function contextMeter(t: Transcript): Node[] {
   const { contextTokens, contextWindow } = t.stats;
   if (!contextWindow || contextTokens === undefined) return [];
   const value = Math.min(1, contextTokens / contextWindow);
   return [
      node('meter', {
         key: 'context',
         role: 'omp.composer.context',
         style: 'bar',
         value,
         label: `${Math.round(value * 100)}%`,
         total: compact(contextWindow),
         title: `Context ${compact(contextTokens)} of ${compact(contextWindow)} tokens`,
         thresholds: { warn: 0.75, bad: 0.9 },
      }),
   ];
}

const PILL = /\u2590\s*(.+?)\s*\u258c/;

/** A status as spans; a `▐ LABEL ▌` pill (pi-eni's mode badge) becomes a toned chip of its own. */
function statusSpans(text: string): { t: string; s?: string }[] {
   const match = PILL.exec(text);
   if (!match || match.index === undefined) return [{ t: text }];
   const label = match[1] ?? '';
   const tone = /NORMAL|OFF/.test(label) ? 'error' : /AUTO/.test(label) ? 'warning' : 'accent';
   const before = text.slice(0, match.index).trim();
   const after = text.slice(match.index + match[0].length).trim();
   return [
      ...(before ? [{ t: `${before} ` }] : []),
      { t: label, s: `strong ${tone}` },
      ...(after ? [{ t: ` ${after}`, s: 'muted' }] : []),
   ];
}

function composerBar(t: Transcript): Node {
   const model = t.model
      ? node('row', { key: 'model', role: 'omp.composer.model', composerPart: 'model', align: 'center', gap: 'xs', title: 'Switch model  Ctrl+L', actions: { click: MODEL_CHIP_ACTION } }, [
           t.thinking ? node('effort', { key: 'effort', level: t.thinking, role: 'omp.composer.model.effort', title: `Thinking effort: ${t.thinking}` }) : node('icon', { key: 'icon', name: 'model' }),
           node('text', { key: 'name', text: t.model.name ?? t.model.id, wrap: 'none' }),
           node('icon', { key: 'chev', name: 'chev' }),
        ])
      : null;
   const extras = node(
      'status',
      { key: 'extras', role: 'omp.composer.extras', composerPart: 'extras', transparent: true, grow: 1 },
      [...t.status].map(([key, text]) => node('seg', { key: `s-${key.trim()}`, role: 'omp.composer.fact', spans: statusSpans(text) }))
   );
   const cost = t.stats.cost || t.subagentCost
      ? [node('text', { key: 'usage', role: 'omp.composer.usage', composerPart: 'usage', text: `${t.stats.cost ? dollars(t.stats.cost) : '$0.00'}${t.subagentCost ? ` (+${dollars(t.subagentCost)})` : ''}`, wrap: 'none', title: 'Session and subagent cost' })]
      : [];
   const submit = t.working
      ? node('text', { key: 'stop', role: 'omp.composer.stop', text: 'Stop', tone: 'error', title: 'Stop  esc', actions: { click: INTERRUPT_ACTION } })
      : node('kbd', { key: 'send', role: 'omp.composer.send', keys: ['enter'], title: 'Send  ⏎', actions: { click: SUBMIT_ACTION } });
   return node('row', { key: 'bar', role: 'omp.composer.bar', composerPart: 'bar', align: 'center', gap: 'sm' }, [
      ...(model ? [model] : []),
      extras,
      ...cost,
      submit,
   ]);
}

const TRAY_STATUS: Record<AgentRun['status'], { status: string; tone: string; word: string }> = {
   failed: { status: 'failed', tone: 'error', word: 'failed' },
   running: { status: 'running', tone: 'accent', word: 'running' },
   done: { status: 'done', tone: 'success', word: 'done' },
   aborted: { status: 'stopped', tone: 'muted', word: 'stopped' },
};
const TRAY_ORDER: AgentRun['status'][] = ['failed', 'running', 'done', 'aborted'];

/** Every subagent the transcript shows, with the tool call that started it, most urgent first. */
export function trayRuns(t: Transcript, dismissed: Set<string>): { run: AgentRun; tool: Tool }[] {
   const runs = t.blocks.flatMap(block => (block.kind === 'tool' && block.agents ? block.agents.map(run => ({ run, tool: block })) : []));
   return runs
      .filter(({ run }) => run.status === 'running' || !dismissed.has(run.taskId))
      .sort((a, b) => TRAY_ORDER.indexOf(a.run.status) - TRAY_ORDER.indexOf(b.run.status));
}

function trayTime(run: AgentRun, tool: Tool, now: number): Node {
   const running = run.status === 'running';
   const ms = run.took ?? (tool.at !== undefined ? now - tool.at : 0);
   return node('elapsed', { key: 'time', role: 'omp.tray.time', age: ms, ...(running ? {} : { stopped: ms }), format: 'short' });
}

function trayCard(run: AgentRun, tool: Tool, now: number): Node {
   const look = TRAY_STATUS[run.status];
   const name = run.category ?? 'task';
   const stats = [run.tokens !== undefined ? `${compact(run.tokens)} tok` : undefined, run.turns !== undefined ? `${run.turns} req` : undefined].filter(Boolean).join(' · ');
   return node('col', { key: `c-${run.taskId}`, role: 'omp.tray.card', item: 'agent', ref: run.taskId, status: look.status, tone: look.tone, aria: `${name}: ${run.summary}, ${look.word}` }, [
      node('row', { key: 'head', role: 'omp.tray.head', gap: 'xs', align: 'center' }, [
         node('row', { key: 'dot', role: 'omp.tray.dot', tone: look.tone }),
         node('text', { key: 'name', role: 'omp.tray.name', text: name, wrap: 'none' }),
         node('text', { key: 'id', role: 'omp.tray.id', text: run.taskId, wrap: 'none' }),
         trayTime(run, tool, now),
         ...(run.tools !== undefined
            ? [node('row', { key: 'tools', role: 'omp.tray.tools', gap: 'xs', align: 'center' }, [node('text', { key: 'n', spans: [{ t: '/', s: 'dim' }, { t: String(run.tools) }] }), node('icon', { key: 'gear', name: 'gear' })])]
            : []),
      ]),
      node('text', { key: 'doing', role: 'omp.tray.doing', text: (run.status === 'running' && run.activity) || run.summary, wrap: 'none' }),
      ...(run.model || stats
         ? [
              node('row', { key: 'meta', role: 'omp.tray.meta', gap: 'sm' }, [
                 ...(run.model ? [node('text', { key: 'model', role: 'omp.tray.model', text: run.model, wrap: 'none' })] : []),
                 ...(stats ? [node('text', { key: 'stats', role: 'omp.tray.stats', text: stats, wrap: 'none' })] : []),
              ]),
           ]
         : []),
      ...(run.status === 'failed' && run.result ? [node('text', { key: 'why', role: 'omp.tray.why', text: run.result.split('\n')[0] ?? '', wrap: 'none' })] : []),
      node('row', { key: 'acts', role: 'omp.tray.acts', gap: 'xs' }, [
         node('button', { key: 'thread', text: run.status === 'running' ? 'Log' : 'Result', variant: 'quiet', actions: { click: `tray.thread=${run.taskId}` } }),
         ...(run.status === 'running' ? [node('button', { key: 'kill', text: 'Stop', variant: 'quiet', actions: { click: `tray.kill=${run.taskId}` } })] : []),
      ]),
   ]);
}

function trayPeek(run: AgentRun, tool: Tool, now: number): Node {
   const look = TRAY_STATUS[run.status];
   const tail = run.status === 'running' ? run.activity : run.result;
   return node('col', { key: 'peek', role: 'omp.tray.peek', ref: run.taskId, gap: 'xs' }, [
      node('row', { key: 'head', role: 'omp.tray.peek.head', gap: 'sm', align: 'center' }, [
         node('row', { key: 'dot', role: 'omp.tray.dot', tone: look.tone }),
         node('text', { key: 'name', role: 'omp.tray.name', text: run.category ?? 'task', wrap: 'none' }),
         node('text', { key: 'meta', role: 'omp.tray.peek.meta', text: [run.model, look.word].filter(Boolean).join(' · '), wrap: 'none' }),
         trayTime(run, tool, now),
      ]),
      node('md', { key: 'task', role: 'omp.tray.peek.task', text: run.prompt ?? run.summary }),
      ...(tail
         ? [node('col', { key: 'tail', role: 'omp.tray.tail' }, [node('text', { key: 'ev', role: 'omp.tray.ev', state: run.status === 'running' ? 'run' : run.status === 'failed' ? 'err' : 'ok', text: tail, wrap: 'word' })])]
         : []),
   ]);
}

/** omp's tray: a card per subagent above the composer, Tern owning layout and keys; hidden while there are none. */
function trayNode(t: Transcript, tray: TrayState, now: number): { node: Node; cards: number } {
   const runs = trayRuns(t, tray.dismissed);
   const peeked = runs.find(({ run }) => run.taskId === tray.peek);
   return { cards: runs.length, node: node(
      'col',
      {
         key: 'tray',
         role: 'omp.tray',
         main: t.working ? 'working' : t.dialogs.length ? 'waiting' : 'idle',
         quiet: !runs.some(({ run }) => run.status === 'running' || run.status === 'failed'),
         focus: 0,
         ...(runs.length ? {} : { hidden: true }),
         ...(peeked ? { peek: peeked.run.taskId } : {}),
      },
      [...runs.map(({ run, tool }) => trayCard(run, tool, now)), ...(peeked ? [trayPeek(peeked.run, peeked.tool, now)] : [])]
   ) };
}

/**
 * What a finished top-level block shows, to settle it in Tern (so its retention may trim it) and settle it again
 * after it changes; undefined while it is still live.
 */
export function settleKey(block: Block): string | undefined {
   switch (block.kind) {
      case 'prompt':
         return 'prompt';
      case 'notice':
         return `${block.tone}|${block.text}`;
      case 'reply':
         if (block.parts.some(part => part.live)) return undefined;
         return `${block.parts.length}|${block.interrupted}|${block.error ?? ''}|${block.usage ? 'usage' : ''}`;
      case 'tool': {
         if (block.status === 'pending' || block.status === 'running') return undefined;
         if (block.agents?.some(run => run.status === 'running')) return undefined;
         const agents = (block.agents ?? []).map(run => `${run.status}:${run.result?.length ?? 0}:${run.tools ?? ''}`).join(',');
         return `${block.status}|${block.output.length}|${block.aboutAgent ?? ''}|${agents}`;
      }
   }
}

export function view(state: ViewState): { main: Node; dock: Node; layer: Node | null } {
   const t = state.transcript;
   const mainChildren: Node[] = t.blocks.length ? t.blocks.map(block => blockNode(block, state)) : [welcome(t.version)];
   const attachments = state.draft.images.length
      ? [
           node(
              'row',
              { key: 'attachments', role: 'omp.composer.chips', composerPart: 'attachments', gap: 'xs', wrap: true },
              state.draft.images.map((image, i) =>
                 node('attachment', {
                    key: `img${i}`,
                    variant: 'pill',
                    name: `image-${i + 1}.${extension(image.mimeType)}`,
                    mime: image.mimeType,
                    size: Math.floor((image.data.length * 3) / 4),
                    blob: state.blobOf(image),
                    removable: true,
                 })
              )
           ),
        ]
      : [];
   const dialog = t.dialogs[0];
   const dockChildren: Node[] = [];
   const widgets = [...t.widgets.values()];
   const widgetNode = (widget: (typeof widgets)[number]): Node =>
      node('col', { key: `widget-${widget.key}`, role: 'omp.composer.widget', gap: 'xs' }, [
         ...widget.lines.map((line, i) => node('text', { key: `line-${i}`, text: line, wrap: 'word' })),
         ...(widget.actions?.length ? [node('row', { key: 'actions', gap: 'sm' }, widget.actions.map((action, i) => node('button', { key: `action-${i}`, text: action.label, actions: { click: `widget:${action.command}` } })))] : []),
      ]);
   const aboveWidgets = widgets.filter(widget => widget.placement === 'aboveEditor').map(widgetNode);
   const belowWidgets = widgets.filter(widget => widget.placement === 'belowEditor').map(widgetNode);
   const hasTodo = t.todo.some(phase => phase.items.length);
   const tray = state.tray ? trayNode(t, state.tray, state.now) : undefined;
   // Tern wants the status row whenever the tray has cards, empty when there is nothing to say: a folded tray's dots live in it.
   if (t.working || hasTodo || tray?.cards)
      dockChildren.push(
         node('row', { key: 'activity', role: 'omp.hud.activity', chatPart: 'hud', align: 'center', gap: 'sm' }, [
            ...(t.working ? [node('col', { key: 'status', role: 'omp.hud.status' }, [workingRow(t, state.now)])] : []),
            ...(hasTodo ? [checklist(t.todo, 'hud', { key: 'todo' })] : []),
         ])
      );
   if (tray) dockChildren.push(tray.node);
   if (t.queue.length)
      dockChildren.push(
         node(
            'col',
            { key: 'queue', role: 'omp.queue', chatPart: 'queue', gap: 'xs' },
            t.queue.map(input =>
               node('row', { key: `q-${input.id}`, role: 'omp.queue.item', align: 'center', gap: 'sm' }, [
                  node('text', {
                     key: 'mode',
                     role: 'omp.queue.mode',
                     spans: [{ t: input.mode === 'steer' ? 'Steer' : 'After turn', s: 'muted' }],
                     wrap: 'none',
                  }),
                  node('text', {
                     key: 'text',
                     ...(state.editingQueued === input.id ? { spans: [{ t: 'Editing in the composer…', s: 'accent' }] } : { text: input.text }),
                     wrap: 'word',
                     grow: 1,
                  }),
                  node('button', {
                     key: 'edit',
                     icon: 'pencil',
                     variant: 'quiet',
                     title: 'Edit this queued message',
                     actions: { click: `${EDIT_QUEUED_ACTION_PREFIX}${input.id}` },
                  }),
                  node('button', {
                     key: 'remove',
                     icon: 'x',
                     variant: 'quiet',
                     title: 'Remove from the queue',
                     actions: { click: `${DEQUEUE_ACTION_PREFIX}${input.id}` },
                  }),
               ])
            )
         )
      );
   dockChildren.push(
      node(
         'col',
         { key: 'composer', role: 'omp.editor', composerPart: 'composer', ask: dialog !== undefined, ...(t.working ? { tone: 'pending' } : {}) },
         [
            ...contextMeter(t),
            ...aboveWidgets,
            ...attachments,
            ...(dialog ? [dialogNode(dialog)] : []),
            node('row', { key: 'line', role: 'omp.composer.line', align: 'start', gap: 'sm', hidden: dialog !== undefined }, [
               node('editor', {
                  key: 'input',
                  text: state.draft.text,
                  cursor: state.draft.cursor,
                  placeholder: state.editingQueued ? 'Edit the queued message; Enter saves it' : state.ready ? 'What are we cooking?' : 'Starting omo…',
                  markdown: true,
                  maxLines: 12,
                  typeahead: !state.ready,
                  sendable: state.ready,
               }),
            ]),
            composerBar(t),
            ...belowWidgets,
         ]
      )
   );
   return {
      main: node('col', { gap: 'md' }, mainChildren),
      dock: node('col', { gap: 'sm' }, dockChildren),
      layer: state.picker ? node('col', {}, [pickerNode(state.picker, COMPOSER_ID)]) : null,
   };
}
