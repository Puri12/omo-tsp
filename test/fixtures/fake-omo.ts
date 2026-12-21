#!/usr/bin/env bun
/**
 * A stand-in for `omo --mode rpc` that plays fixed scenarios, so every omo-tsp view can be brought up in Tern on
 * demand: `OMO_TSP_COMMAND=test/fixtures/fake-omo.ts bun src/main.ts`, then send `tools`, `agents`, `ask`,
 * `errors` or `stream`. Event shapes are copied from captures of omo 5.1.101.
 */
import { createInterface } from 'node:readline';
import { appendFileSync } from 'node:fs';

type Json = Record<string, unknown>;

const STEP_MS = Number(process.env.FAKE_OMO_STEP_MS ?? 250);
const emit = (record: Json): void => void process.stdout.write(`${JSON.stringify(record)}\n`);
const pause = (ms = STEP_MS): Promise<void> => new Promise(resolve => setTimeout(resolve, ms));
const answers = new Map<string, (response: Json) => void>();
let model = { id: 'cc/claude-opus-5-5', provider: 'puri-rm-rf', name: 'Claude Opus 5.5 (rm-rf)' };
let thinking = 'medium';
let call = 0;

const ui = (method: string, fields: Json): Promise<Json> => {
   const id = `ui-${++call}`;
   emit({ type: 'extension_ui_request', id, method, ...fields });
   return new Promise(resolve => answers.set(id, resolve));
};
const status = (statusKey: string, statusText?: string): void =>
   emit({ type: 'extension_ui_request', id: `st-${++call}`, method: 'setStatus', statusKey, ...(statusText ? { statusText } : {}) });

async function say(text: string, thought?: string, handoffs?: unknown[]): Promise<void> {
   emit({ type: 'message_start', message: { role: 'assistant', content: [] } });
   if (thought) {
      emit({ type: 'message_update', assistantMessageEvent: { type: 'thinking_start' } });
      for (const chunk of thought.match(/.{1,24}/gs) ?? []) {
         emit({ type: 'message_update', assistantMessageEvent: { type: 'thinking_delta', delta: chunk } });
         await pause(40);
      }
      emit({ type: 'message_update', assistantMessageEvent: { type: 'thinking_end' } });
   }
   emit({ type: 'message_update', assistantMessageEvent: { type: 'text_start' } });
   for (const chunk of text.match(/.{1,16}/gs) ?? []) {
      emit({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: chunk } });
      await pause(30);
   }
   emit({ type: 'message_update', assistantMessageEvent: { type: 'text_end' } });
   emit({ type: 'message_end', message: { role: 'assistant', stopReason: 'stop', content: [{ type: 'text', text }] }, ...(handoffs ? { handoffs } : {}) });
}

type Partial = string | { text: string; details: Json };

async function tool(name: string, args: Json, result: { text: string; details?: Json; isError?: boolean; partial?: Partial[] }): Promise<void> {
   const toolCallId = `call-${++call}`;
   emit({ type: 'message_start', message: { role: 'assistant', content: [] } });
   emit({ type: 'message_update', assistantMessageEvent: { type: 'toolcall_end', toolCall: { type: 'toolCall', id: toolCallId, name, arguments: args } } });
   emit({ type: 'message_end', message: { role: 'assistant', stopReason: 'toolUse' } });
   emit({ type: 'tool_execution_start', toolCallId, toolName: name, args });
   for (const part of result.partial ?? []) {
      await pause();
      const { text, details } = typeof part === 'string' ? { text: part, details: undefined } : part;
      emit({ type: 'tool_execution_update', toolCallId, toolName: name, partialResult: { content: [{ type: 'text', text }], details } });
   }
   await pause();
   emit({
      type: 'tool_execution_end',
      toolCallId,
      toolName: name,
      isError: result.isError === true,
      result: { content: [{ type: 'text', text: result.text }], details: result.details },
   });
}

const todoState = (phases: Json[]): void =>
   emit({ type: 'entry_appended', entry: { type: 'custom', customType: 'senpi.todo-state', data: { schema: 'v2', phases } } });

const SCENARIOS: Record<string, () => Promise<void>> = {
   async tools() {
      const phases = (a: string, b: string) => [
         { name: 'Inspect', tasks: [{ content: 'Read the config loader', status: a }] },
         { name: 'Change', tasks: [{ content: 'Raise the retry limit', status: b }, { content: 'Run the tests', status: 'pending' }] },
      ];
      await tool('todo', { op: 'init' }, { text: 'Todo list ready', details: { phases: phases('in_progress', 'pending') } });
      todoState(phases('in_progress', 'pending'));
      await tool('read', { path: 'src/config.ts' }, { text: 'export const retries = 3;\nexport const timeoutMs = 5_000;' });
      await tool('grep', { pattern: 'retries', path: 'src' }, { text: 'src/config.ts:1: export const retries = 3;\nsrc/client.ts:14: for (let i = 0; i < retries; i++) {' });
      await tool(
         'edit',
         { path: 'src/config.ts' },
         { text: 'Edited src/config.ts', details: { diff: '- 1 export const retries = 3;\n+ 1 export const retries = 5;\n  2 export const timeoutMs = 5_000;' } }
      );
      await tool('write', { path: 'docs/retries.md', content: '# Retries\n\nThe client now retries **5** times.\n' }, { text: 'Wrote docs/retries.md' });
      todoState(phases('completed', 'completed'));
      await tool(
         'eval',
         { language: 'js', summary: 'Running the test suite', code: 'const r = await tool.bash({ command: "bun test" });\nprint(r.text);' },
         { text: '\u001b[32m 42 pass\u001b[0m\n  0 fail\nRan 42 tests across 7 files. [1.20s]', partial: ['1/1 cells running', ' 12 pass'] }
      );
      await tool('bash', { command: 'git diff --stat' }, { text: ' src/config.ts   | 2 +-\n docs/retries.md | 3 +++\n 2 files changed, 4 insertions(+), 1 deletion(-)' });
      await tool('web_search', { query: 'exponential backoff jitter' }, { text: '1. Exponential Backoff And Jitter - AWS Architecture Blog' });
      await tool('todo', { op: 'done', task: 'Run the tests' }, { text: 'done', details: { phases: phases('completed', 'completed').map(p => ({ ...p, tasks: (p.tasks as Json[]).map(t => ({ ...t, status: 'completed' })) })) } });
      todoState(phases('completed', 'completed').map(p => ({ ...p, tasks: (p.tasks as Json[]).map(t => ({ ...t, status: 'completed' })) })));
      await say('Raised the retry limit to **5** and documented it. All `42` tests pass.', 'The loader reads `retries` from config; bumping it is a one-line change.');
   },
   async agents() {
      const start = async (summary: string, category: string, id: string): Promise<void> =>
         tool('task', { category, prompt: `Steps:\n1. ${summary}.\n2. Report back.`, task_summary: summary, run_in_background: true }, {
            text: `Started task ${summary} (${id}, running)`,
            details: { task_id: id, status: 'running', task_summary: summary, category, resolved_model: { display: category === 'quick' ? 'Claude Haiku 5.5' : 'Claude Opus 5.5' } },
         });
      await start('Audit the retry call sites', 'quick', 'st_fake1');
      await start('Draft the migration plan', 'deep-low', 'st_fake2');
      await tool('task_send', { to: 'st_fake2', message: 'Keep the plan to **one page**.' }, { text: 'Delivered to st_fake2 as steer.', details: { kind: 'steered', task_id: 'st_fake2', status: 'running' } });
      await tool('task_cancel', { task_id: 'st_fake2' }, { text: 'Cancelled st_fake2.', details: { task_id: 'st_fake2', status: 'cancelled' } });
      const child = (task_id: string, task_summary: string, status: string) => ({ task_id, task_summary, category: 'quick', resolved_model: { display: 'Claude Haiku 5.5' }, status });
      const progress = (a: string, b: string) => ({
         text: `1. lint · ${a}\n2. types · ${b}`,
         details: {
            status: 'running',
            progress: { activity: `lint · category:quick(haiku) · ${a} · running\ntypes · category:quick(haiku) · ${b} · running` },
            items: [child('st_fake3', 'Lint the workspace', 'running'), child('st_fake4', 'Check the types', 'running')],
         },
      });
      await tool(
         'task',
         { run_in_background: false, tasks: [{ prompt: 'Lint', task_summary: 'Lint the workspace', category: 'quick' }, { prompt: 'Types', task_summary: 'Check the types', category: 'quick' }] },
         {
            partial: [progress('turn 1 (1 tool)', 'starting'), progress('turn 2 (3 tools)', 'turn 1 (2 tools)'), progress('turn 3 (5 tools)', 'turn 2 (4 tools)')],
            text: 'Batch completed.\n1. st_fake3 (completed): No lint errors.\n\n[task_id: st_fake3 - continue with task_send(to="st_fake3", message="...")]\n2. st_fake4 (failed): `tsc` found **2** errors.\n\n[task_id: st_fake4 - continue with task_send(to="st_fake4", message="...")]',
            details: { task_id: 'st_fake3', status: 'completed', items: [{ task_id: 'st_fake3', status: 'completed' }, { task_id: 'st_fake4', status: 'failed' }] },
         }
      );
      await say('One background subagent is still running; the lint and type checks are done.');
      emit({ type: 'agent_settled' });
      await pause(3000);
      emit({
         type: 'message_start',
         message: {
            role: 'custom',
            customType: 'omo-senpi:wake',
            details: {
               producerDetails: [
                  {
                     customType: 'senpi-task.completion',
                     details: [
                        {
                           task_id: 'st_fake1',
                           status: 'completed',
                           duration_ms: 7488,
                           final_response: 'Found **3** retry loops: `client.ts:14`, `sync.ts:40`, `upload.ts:88`.',
                           resolved_model: { display: 'Claude Haiku 5.5' },
                           run_stats: { tool_calls: 5, total_tokens: 103757 },
                        },
                     ],
                  },
               ],
            },
         },
      });
   },
   async question() {
      const result = await ui('question', {
         questions: [
            { id: 'db', header: 'Database', question: 'Which database?', options: [{ label: 'PostgreSQL', description: 'Relational' }, { label: 'SQLite', description: 'Embedded' }], multiSelect: false },
            { id: 'parts', header: 'Parts', question: 'Which parts?', options: [{ label: 'API' }, { label: 'UI' }], multiSelect: true },
         ],
         waitForAnswer: true,
      });
      await say(`Question answered: \`${JSON.stringify(result.answers)}\`.`);
   },
   async jobs() {
      const started = Date.now();
      emit({
         type: 'background_set',
         items: [
            { kind: 'bash_session', id: 'bash_1', description: 'npm run dev', startedAtMs: started - 4000 },
            { kind: 'eval_cell', id: 'cell_1', description: 'Read inputs', startedAtMs: started - 1000 },
         ],
      });
      emit({
         type: 'extension_event',
         name: 'job_widget_state',
         data: {
            v: 1,
            jobs: [
               {
                  id: 'bash_1',
                  kind: 'bash',
                  state: 'live',
                  updatedAtMs: started,
                  view: {
                     title: 'Dev server',
                     headline: { text: '3', label: 'reloads' },
                     stage: 'watching src/',
                     blocks: [
                        { kind: 'meter', label: 'build', value: 0.6, text: '6 / 10' },
                        { kind: 'spark', label: 'reload ms', values: [120, 80, 95, 60] },
                        { kind: 'stat', label: 'errors', text: '0' },
                     ],
                     lines: ['[vite] page reload src/main.ts', '[vite] hmr update /src/app.css'],
                  },
               },
            ],
         },
      });
      await pause(900);
      emit({ type: 'background_set', items: [{ kind: 'eval_cell', id: 'cell_1', description: 'Read inputs', startedAtMs: started - 1000 }] });
      await pause(900);
      emit({ type: 'background_set', items: [] });
      await say('Jobs started and finished.');
   },
   async ask() {
      const picked = await ui('select', { title: 'Which retry policy should I use?', options: ['Exponential backoff', 'Fixed delay', 'No retries'] });
      const confirmed = await ui('confirm', { title: 'Apply the change?', message: `This edits **src/config.ts** to use _${String(picked.value ?? 'nothing')}_.` });
      const named = await ui('input', { title: 'Name the new setting', prefill: 'retryPolicy' });
      await say(`You chose **${String(picked.value ?? 'nothing')}**, confirmed: \`${String(confirmed.confirmed ?? false)}\`, name: \`${String(named.value ?? '')}\`.`);
   },
   async unsupported() {
      emit({ type: 'extension_ui_request', id: `ff-${++call}`, method: 'setFooter', title: 'Footer', message: 'Build 41 running' });
      emit({ type: 'extension_ui_request', id: `ff-${++call}`, method: 'setFooter', title: 'Footer', message: 'Build 42 ready', footerLines: ['main', 'clean'] });
      const empty = await ui('select', { title: 'Pick a branch', options: [] });
      const custom = await ui('pickDate', { title: 'When should I deploy?', message: 'Pick a day for the rollout.', timeout: 60000 });
      await say(`empty select: \`${JSON.stringify(empty)}\`, pickDate: \`${JSON.stringify(custom)}\`. UNSUPPORTED-DONE`);
   },
   async errors() {
      ui('notify', { message: 'Memory sync is slow today.', notifyType: 'warning' });
      emit({ type: 'extension_error', extensionPath: '<builtin:websearch>', error: 'Search provider returned 429' });
      emit({ type: 'auto_retry_start', attempt: 1, maxAttempts: 3, errorMessage: 'overloaded_error' });
      await tool('bash', { command: 'bun run build' }, { text: 'error: Cannot find module "./missing"', isError: true });
      emit({ type: 'message_start', message: { role: 'assistant', content: [] } });
      emit({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'The build failed, so I tried' } });
      emit({ type: 'message_end', message: { role: 'assistant', stopReason: 'error', errorMessage: 'Provider error: 529 overloaded' } });
   },
   async replaced() {
      // An extension swapping the live session (`ctx.newSession()`), which omo announces only by this broadcast.
      emit({ type: 'session_replaced', replacedSessionId: 'old', replacedSessionFile: '/tmp/fake-old.jsonl', durableSessionId: 'new', sessionFile: '/tmp/fake-replaced.jsonl', cwd: process.cwd(), sessionName: 'replaced by extension' });
   },
   async lifecycle() {
      status('fixture', 'Phase 4 fixture');
      emit({ type: 'extension_ui_request', id: `w-${++call}`, method: 'setWidget', widgetKey: 'phase4', widgetLines: ['Phase 4 fixture', 'Lifecycle events'], widgetPlacement: 'aboveEditor', widgetActions: [{ label: 'Run check', command: '/phase4-check' }] });
      emit({ type: 'extension_ui_request', id: `e-${++call}`, method: 'set_editor_text', text: '/phase4-check' });
      emit({ type: 'extension_ui_request', id: `c-${++call}`, method: 'setSubagentCost', costUsd: 1.27 });
      emit({ type: 'compaction_start', reason: 'threshold' });
      emit({ type: 'compaction_end', reason: 'threshold', result: { tokensBefore: 150000, estimatedTokensAfter: 32000 }, willRetry: true });
      emit({ type: 'auto_retry_start', attempt: 1, maxAttempts: 3, errorMessage: 'overloaded_error' });
      emit({ type: 'auto_retry_end', success: true, attempt: 2 });
      emit({ type: 'retry_fallback_applied', from: 'a/model', to: 'b/model', reason: 'transient', chainKey: 'a/model' });
      emit({ type: 'retry_fallback_exhausted', chainKey: 'a/model', lastError: 'all fallback models failed', failures: [{ model: 'a/model', reason: 'billing', error: '400 out of extra usage' }, { model: 'b/model', reason: 'transient', error: 'Connection error.' }] });
      emit({ type: 'message_start', message: { role: 'custom', customType: 'omo-senpi:wake', details: { producerDetails: [] } } });
      emit({ type: 'service_tier_changed', tier: 'priority', fastMode: true });
      emit({ type: 'skill_invocation', skills: [{ name: 'debugging', syntax: 'dollar' }, { name: 'review', syntax: 'slash' }] });
      const handoff = 'Ask: check every lifecycle event - wanted: each one visible. For you: they all render. Now: Report the result. Next: Run the jobs scenario.';
      await say(`Phase 4 lifecycle fixture complete.\n\n${handoff}`, 'Checking every lifecycle event is visible.', [
         { shape: 'claude', block: handoff, answer: 'they all render.', now: 'Report the result.', next: 'Run the jobs scenario.', contentIndex: 0 },
      ]);
   },
   async stream() {
      await say(
         [
            '## Retry plan',
            '',
            '| Step | Change |',
            '| --- | --- |',
            '| 1 | Add jitter to `backoff()` |',
            '| 2 | Cap the delay at 30 s |',
            '',
            '```ts',
            'export function backoff(attempt: number): number {',
            '   return Math.min(30_000, 2 ** attempt * 100) * (0.5 + Math.random());',
            '}',
            '```',
            '',
            '- keeps the first retry fast',
            '- spreads clients out under load',
         ].join('\n'),
         'Jitter avoids synchronized retries; a cap keeps the worst case bounded.'
      );
   },
};

async function runPrompt(message: string): Promise<void> {
   emit({ type: 'agent_start' });
   emit({ type: 'message_start', message: { role: 'user', content: [{ type: 'text', text: message }] } });
   const scenario = SCENARIOS[message.trim().split(/\s+/)[0] ?? ''];
   if (scenario) await scenario();
   else await say(`Fake omo knows: ${Object.keys(SCENARIOS).map(name => `\`${name}\``).join(', ')}.`);
   emit({ type: 'agent_settled' });
}

const models = [
   { id: 'cc/claude-opus-5-5', provider: 'puri-rm-rf', name: 'Claude Opus 5.5 (rm-rf)', supportedThinkingLevels: ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] },
   { id: 'cc/claude-haiku-5-5', provider: 'puri-rm-rf', name: 'Claude Haiku 5.5 (rm-rf)', supportedThinkingLevels: ['off', 'low', 'medium'] },
   { id: 'gpt-5.5', provider: 'openai', name: 'GPT-5.5', supportedThinkingLevels: ['off'] },
   { id: 'gemini-3-pro', provider: 'google', name: 'Gemini 3 Pro' },
];

const respond = (id: unknown, command: string, data?: unknown): void => emit({ type: 'response', id, command, success: true, data });

createInterface({ input: process.stdin }).on('line', line => {
   const request = JSON.parse(line) as Json;
   if (process.env.FAKE_OMO_RECORD) appendFileSync(process.env.FAKE_OMO_RECORD, `${line}\n`);
   switch (request.type) {
      case 'set_client_info':
         return request.id === undefined ? undefined : respond(request.id, 'set_client_info', { role: 'interactive_user' });
      case 'get_protocol_info':
         return respond(request.id, 'get_protocol_info', {
            protocolVersion: 1,
            capabilities: ['session_model_scope', 'eval_cells', 'queued_message_revision', 'background_set'],
         });
      case 'eval_cells.stop':
         respond(request.id, 'eval_cells.stop', { cellId: request.cellId, state: 'cancelled' });
         return emit({ type: 'background_set', items: [] });
      case 'get_state':
         return respond(request.id, 'get_state', { model, thinkingLevel: thinking, isStreaming: false, sessionName: 'fake session', fastMode: false });
      case 'get_fast_mode':
         return respond(request.id, 'get_fast_mode', { enabled: false, serviceTier: 'default' });
      case 'get_session_stats':
         return respond(request.id, 'get_session_stats', { contextUsage: { tokens: 1200, contextWindow: 200_000 }, cost: 0 });
      case 'get_messages':
         return respond(request.id, 'get_messages', { messages: [] });
      case 'get_available_models':
         return respond(request.id, 'get_available_models', { models });
      case 'get_available_thinking_levels':
         return respond(request.id, 'get_available_thinking_levels', { levels: ['off', 'low', 'medium', 'high', 'max'] });
      case 'get_commands':
         return respond(request.id, 'get_commands', {
            commands: [
               { name: 'todo', description: 'Show or edit the todo list', source: 'extension' },
               { name: 'goal', description: 'Set a goal for this thread', source: 'extension' },
               { name: 'handoff', description: 'Write a handoff note', source: 'extension' },
               { name: 'screen-only', description: 'Opens a terminal-only picker (shows nothing over rpc)', source: 'extension' },
               { name: 'notify-me', description: 'Shows a notice', source: 'extension' },
               { name: 'git', description: 'Commit, push, rebase', source: 'skill' },
            ],
         });
      case 'set_model': {
         const next = models.find(m => m.id === request.modelId && m.provider === request.provider);
         if (next) model = next;
         respond(request.id, 'set_model', model);
         return emit({ type: 'model_changed', model, thinkingLevel: thinking });
      }
      case 'set_thinking_level':
         thinking = String(request.level);
         respond(request.id, 'set_thinking_level');
         return emit({ type: 'thinking_level_changed', level: thinking });
      case 'abort':
         return respond(request.id, 'abort');
      case 'new_session':
         return respond(request.id, 'new_session', { cancelled: false });
      case 'prompt': {
         // Extension commands run in place, as omo's do: `command_invocation`, what the command shows, then the answer.
         const command = /^\/(screen-only|notify-me|task-kill)\b/.exec(String(request.message))?.[1];
         if (command) {
            emit({ type: 'command_invocation', command: { name: command, source: 'extension', syntax: 'slash' } });
            if (command === 'notify-me') emit({ type: 'extension_ui_request', id: `n-${++call}`, method: 'notify', message: 'notify-me ran', notifyType: 'info' });
            if (command === 'task-kill') emit({ type: 'extension_ui_request', id: `n-${++call}`, method: 'notify', message: `task-kill ran: ${String(request.message)}`, notifyType: 'info' });
            return respond(request.id, 'prompt', { disposition: 'handled' });
         }
         respond(request.id, 'prompt', { disposition: 'started' });
         void runPrompt(String(request.message));
         return;
      }
      case 'extension_ui_response':
         answers.get(String(request.id))?.(request);
         answers.delete(String(request.id));
         return;
   }
});

status('eni', '\u001b[1m 🔒 AUTO \u001b[22m claude/opus-5-5');
status('memory', 'mem: fake 1m ago');
emit({ type: 'background_set', items: [] });
