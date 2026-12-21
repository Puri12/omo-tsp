import { describe, expect, test } from 'bun:test';
import type { RpcEvent } from '../src/rpc.ts';
import { applyEvent, applyTaskLog, applyUiRequest, emptyTranscript, finishShell, loadMessages, shellBlock, type Transcript } from '../src/transcript.ts';

const feed = (t: Transcript, events: object[], start = 1000): void => {
   events.forEach((event, i) => applyEvent(t, event as RpcEvent, start + i * 100));
};
const ame = (assistantMessageEvent: object) => ({ type: 'message_update', assistantMessageEvent });

describe('applyEvent', () => {
   test('renders compaction lifecycle notices', () => {
      const t = emptyTranscript();
      applyEvent(t, { type: 'compaction_start', reason: 'threshold' }, 0);
      applyEvent(t, { type: 'compaction_end', reason: 'threshold', result: { tokensBefore: 150000, estimatedTokensAfter: 32000 }, willRetry: true }, 1);
      applyEvent(t, { type: 'compaction_start', reason: 'overflow' }, 2);
      applyEvent(t, { type: 'compaction_end', aborted: false, result: null, errorMessage: 'quota exceeded' }, 3);
      expect(t.blocks.filter(b => b.kind === 'notice').map(b => b.kind === 'notice' ? b.text : '')).toEqual([
         'Compacting the context… (threshold)',
         'Context compacted (150K → 32K tokens); retrying prompt.',
         'Compacting the context… (overflow)',
         'Context compaction failed: quota exceeded',
      ]);
   });

   test('shows the custom messages omo displays and keeps hidden ones as model context only', () => {
      const t = emptyTranscript();
      const custom = (customType: string, display: boolean, content: string) => ({ type: 'message_start', message: { role: 'custom', customType, display, content } });
      applyEvent(t, custom('environment-context', false, '<environment_context><cwd>/w</cwd></environment_context>'), 0);
      applyEvent(t, custom('loop-guard:notice', true, '<system-reminder>\nLOOP GUARD - you called `eval` 3 times.\n</system-reminder>'), 1);
      applyEvent(t, custom('senpi-terminal:restore-digest', true, 'Terminal state after restart: restored 3\n- mon_a\n- mon_b\n- mon_c'), 2);
      expect(t.blocks).toMatchObject([
         { kind: 'notice', tone: 'warning', text: 'LOOP GUARD - you called `eval` 3 times.' },
         { kind: 'notice', tone: 'info', text: 'Terminal state after restart: restored 3', detail: { head: '3 more lines', lines: ['- mon_a', '- mon_b', '- mon_c'] } },
      ]);
   });

   test('renders retry completion and fallback notices', () => {
      const t = emptyTranscript();
      applyEvent(t, { type: 'auto_retry_start', attempt: 1, maxAttempts: 3, errorMessage: 'overloaded' }, 0);
      applyEvent(t, { type: 'auto_retry_end', success: true, attempt: 2 }, 1);
      applyEvent(t, { type: 'retry_fallback_applied', from: 'a/model', to: 'b/model', reason: 'billing', chainKey: 'a/model' }, 2);
      applyEvent(t, { type: 'retry_fallback_exhausted', chainKey: 'a/model', lastError: 'all unavailable' }, 3);
      expect(t.blocks.filter(b => b.kind === 'notice').map(b => b.kind === 'notice' ? b.text : '')).toEqual([
         'Retrying (1/3): overloaded',
         'Retry succeeded on attempt 2.',
         'Fallback: a/model → b/model (billing, a/model).',
         'Fallback exhausted (a/model): all unavailable',
      ]);
      applyEvent(
         t,
         {
            type: 'retry_fallback_exhausted',
            chainKey: 'a/model',
            lastError: 'Connection error.',
            failures: [
               { model: 'a/model', reason: 'billing', error: '400 out of extra usage' },
               { model: 'b/model', reason: 'transient', error: 'Connection error.' },
            ],
         },
         4
      );
      expect(t.blocks.at(-1)).toMatchObject({
         tone: 'error',
         detail: { head: '2 models failed', lines: ['a/model (billing): 400 out of extra usage', 'b/model (transient): Connection error.'] },
      });
   });
   test('streams thinking and text into one reply and closes the thought with its duration', () => {
      const t = emptyTranscript();
      feed(t, [
         { type: 'message_start', message: { role: 'user', content: [{ type: 'text', text: 'hi' }] } },
         { type: 'message_start', message: { role: 'assistant', content: [] } },
         ame({ type: 'thinking_start' }),
         ame({ type: 'thinking_delta', delta: 'hmm' }),
         ame({ type: 'thinking_end' }),
         ame({ type: 'text_start' }),
         ame({ type: 'text_delta', delta: 'DO' }),
         ame({ type: 'text_delta', delta: 'NE' }),
         ame({ type: 'text_end' }),
         { type: 'message_end', message: { role: 'assistant', stopReason: 'stop' } },
      ]);
      expect(t.blocks.map(b => b.kind)).toEqual(['prompt', 'reply']);
      const reply = t.blocks[1];
      if (reply?.kind !== 'reply') throw new Error('expected a reply');
      expect(reply.parts).toEqual([
         { type: 'thought', text: 'hmm', live: false, at: 1200, took: 200 },
         { type: 'text', text: 'DONE', live: false },
      ]);
   });

   test('follows a tool call from the streamed call to its result and drops the empty reply around it', () => {
      const t = emptyTranscript();
      const call = { type: 'toolCall', id: 'tc1', name: 'bash', arguments: { command: 'echo hi' } };
      feed(t, [
         { type: 'message_start', message: { role: 'assistant', content: [] } },
         ame({ type: 'toolcall_start', contentIndex: 0, partial: { content: [{ ...call, arguments: {} }] } }),
         ame({ type: 'toolcall_end', contentIndex: 0, toolCall: call }),
         { type: 'message_end', message: { role: 'assistant', stopReason: 'toolUse' } },
         { type: 'tool_execution_start', toolCallId: 'tc1', toolName: 'bash', args: call.arguments },
         { type: 'tool_execution_update', toolCallId: 'tc1', partialResult: { content: [{ type: 'text', text: 'h' }] } },
         {
            type: 'tool_execution_end',
            toolCallId: 'tc1',
            isError: false,
            result: { content: [{ type: 'text', text: 'hi' }, { type: 'text', text: '<system-reminder>\nmodel only\n</system-reminder>' }] },
         },
      ]);
      expect(t.blocks).toEqual([
         { kind: 'tool', id: 'tc1', name: 'bash', args: { command: 'echo hi' }, status: 'done', output: 'hi', details: undefined, at: 1400, took: 200 },
      ]);
   });

   test('marks unfinished tools cancelled and an aborted reply interrupted when the run settles', () => {
      const t = emptyTranscript();
      feed(t, [
         { type: 'agent_start' },
         { type: 'message_start', message: { role: 'assistant', content: [] } },
         ame({ type: 'text_delta', delta: 'partial' }),
         { type: 'message_end', message: { role: 'assistant', stopReason: 'aborted' } },
         { type: 'tool_execution_start', toolCallId: 'tc9', toolName: 'read', args: { path: 'a.ts' } },
         { type: 'agent_settled' },
      ]);
      expect(t.working).toBe(false);
      expect(t.blocks.map(b => (b.kind === 'reply' ? `reply:${b.interrupted}` : b.kind === 'tool' ? `tool:${b.status}` : b.kind))).toEqual([
         'reply:true',
         'tool:cancelled',
      ]);
   });

   test('sums a turn\'s usage over its messages and hangs it under the last reply when the run settles', () => {
      const t = emptyTranscript();
      const usage = (input: number, output: number, cost: number) => ({ input, output, cacheRead: 1000, cost: { total: cost } });
      feed(t, [
         { type: 'agent_start' },
         { type: 'message_start', message: { role: 'assistant', content: [] } },
         ame({ type: 'text_delta', delta: 'checking' }),
         { type: 'message_end', message: { role: 'assistant', stopReason: 'toolUse', usage: usage(100, 20, 0.1) } },
         { type: 'message_start', message: { role: 'assistant', content: [] } },
         ame({ type: 'text_delta', delta: 'DONE' }),
         { type: 'message_end', message: { role: 'assistant', stopReason: 'stop', usage: usage(300, 5, 0.2) } },
         { type: 'agent_settled' },
      ]);
      const replies = t.blocks.filter(b => b.kind === 'reply');
      expect(replies.map(r => (r.kind === 'reply' ? r.usage : undefined))).toEqual([
         undefined,
         { elapsedMs: 700, input: 2400, output: 25, cost: 0.30000000000000004 },
      ]);
      expect(t.turn).toBeUndefined();
   });

   test('a tool the person interrupted ends cancelled, not failed', () => {
      const t = emptyTranscript();
      feed(t, [
         { type: 'agent_start' },
         { type: 'tool_execution_start', toolCallId: 'x1', toolName: 'eval', args: {} },
      ]);
      t.aborting = true;
      feed(t, [
         { type: 'tool_execution_end', toolCallId: 'x1', isError: true, result: { content: [{ type: 'text', text: 'Tool execution aborted' }] } },
         { type: 'agent_settled' },
      ]);
      expect(t.blocks[0]).toMatchObject({ kind: 'tool', status: 'cancelled' });
      expect(t.aborting).toBe(false);
   });

   test('follows omo\'s ordered queue from queue_update, dropping entries without an id', () => {
      const t = emptyTranscript();
      applyEvent(
         t,
         {
            type: 'queue_update',
            steering: ['STEER'],
            followUp: ['LATER'],
            ordered: [
               { text: 'STEER', mode: 'steer', enqueueOrder: 1, queuedId: 'q_1', revision: 1 },
               { text: 'LATER', mode: 'followUp', enqueueOrder: 2, queuedId: 'q_2', revision: 1 },
               { text: 'no id', mode: 'steer' },
            ],
         },
         0
      );
      expect(t.queue).toEqual([
         { id: 'q_1', text: 'STEER', mode: 'steer' },
         { id: 'q_2', text: 'LATER', mode: 'followUp' },
      ]);
      applyEvent(t, { type: 'queue_update', steering: [], followUp: [], ordered: [] }, 1);
      expect(t.queue).toEqual([]);
   });

   test('a !command streams into its shell block and settles from omo\'s bash result', () => {
      const t = emptyTranscript();
      const shell = shellBlock('ls', false, 100);
      t.blocks.push(shell);
      applyEvent(t, { type: 'bash_execution_update', delta: 'a\n' }, 150);
      applyEvent(t, { type: 'bash_execution_update', delta: 'b\n' }, 160);
      expect(shell.output).toBe('a\nb\n');
      finishShell(shell, { output: 'a\nb\n', exitCode: 2, cancelled: false, truncated: false }, 400);
      expect(shell).toMatchObject({ status: 'error', took: 300, shell: 'shared', output: 'a\nb\n\n[exit 2]' });
      const hidden = shellBlock('pwd', true, 0);
      finishShell(hidden, { output: '/w\n', exitCode: 0, cancelled: true });
      expect(hidden).toMatchObject({ status: 'cancelled', shell: 'hidden' });
   });

   test('reads the todo list from senpi todo-state entries', () => {
      const t = emptyTranscript();
      applyEvent(
         t,
         {
            type: 'entry_appended',
            entry: {
               type: 'custom',
               customType: 'senpi.todo-state',
               data: {
                  schema: 'v2',
                  phases: [
                     {
                        name: 'P',
                        tasks: [
                           { content: 'a', status: 'completed' },
                           { content: 'b', status: 'in_progress' },
                           { content: 'c', status: 'abandoned' },
                           { content: 'd', status: 'pending' },
                        ],
                     },
                  ],
               },
            },
         },
         0
      );
      expect(t.todo).toEqual([
         {
            name: 'P',
            items: [
               { text: 'a', status: 'done' },
               { text: 'b', status: 'active' },
               { text: 'c', status: 'dropped' },
               { text: 'd', status: 'pending' },
            ],
         },
      ]);
   });
});

describe('subagents', () => {
   test('a background task starts as a running agent and completes from its wake message', () => {
      const t = emptyTranscript();
      feed(t, [
         { type: 'tool_execution_start', toolCallId: 'k1', toolName: 'task', args: { category: 'quick', prompt: 'run it', task_summary: 'Run it' } },
         {
            type: 'tool_execution_end',
            toolCallId: 'k1',
            isError: false,
            result: {
               content: [{ type: 'text', text: 'Started task' }],
               details: { task_id: 'st_1', status: 'running', task_summary: 'Run it', category: 'quick', resolved_model: { display: 'Haiku' } },
            },
         },
      ]);
      const run = t.blocks[0];
      if (run?.kind !== 'tool') throw new Error('expected the task tool');
      expect(run.agents).toEqual([{ taskId: 'st_1', summary: 'Run it', status: 'running', category: 'quick', model: 'Haiku', prompt: 'run it' }]);

      applyEvent(
         t,
         {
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
                              task_id: 'st_1',
                              status: 'completed',
                              duration_ms: 7488,
                              final_response: 'sub-ok',
                              resolved_model: { display: 'Claude Haiku' },
                              run_stats: { tool_calls: 5, total_tokens: 103757 },
                           },
                        ],
                     },
                  ],
               },
            },
         },
         5000
      );
      expect(run.agents).toEqual([
         {
            taskId: 'st_1',
            summary: 'Run it',
            status: 'done',
            category: 'quick',
            model: 'Claude Haiku',
            prompt: 'run it',
            tools: 5,
            tokens: 103757,
            took: 7488,
            result: 'sub-ok',
         },
      ]);
   });

   test('a background child shows progress from its task log, and calls on it name it and change its state', () => {
      const t = emptyTranscript();
      feed(t, [
         { type: 'tool_execution_start', toolCallId: 'k1', toolName: 'task', args: { prompt: 'sleep', task_summary: 'slow sleeper', run_in_background: true } },
         { type: 'tool_execution_end', toolCallId: 'k1', isError: false, result: { content: [], details: { task_id: 'st_s', status: 'running' } } },
      ]);
      const run = t.blocks[0]?.kind === 'tool' ? t.blocks[0].agents?.[0] : undefined;
      if (!run) throw new Error('expected the agent row');
      const log = [
         { type: 'transition_applied', payload: { status: 'running' } },
         { type: 'tool_execution', payload: { tool: 'todo', is_error: false } },
         { type: 'tool_execution', payload: { tool: 'bash', is_error: false } },
      ];
      applyTaskLog(run, `${log.map(entry => JSON.stringify(entry)).join('\n')}\n{"type":"tool_exec`);
      expect([run.tools, run.activity]).toEqual([2, 'bash · 2 tool calls']);

      feed(t, [
         { type: 'tool_execution_start', toolCallId: 'k2', toolName: 'task_send', args: { to: 'st_s', message: 'hurry up' } },
         { type: 'tool_execution_end', toolCallId: 'k2', isError: false, result: { content: [{ type: 'text', text: 'Delivered' }], details: { kind: 'steered', status: 'running' } } },
      ]);
      expect(t.blocks[1]).toMatchObject({ name: 'task_send', aboutAgent: 'slow sleeper' });
      expect(run.activity).toBe('message received');
      feed(t, [
         { type: 'tool_execution_start', toolCallId: 'k3', toolName: 'task_cancel', args: { task_id: 'st_s' } },
         { type: 'tool_execution_end', toolCallId: 'k3', isError: false, result: { content: [{ type: 'text', text: 'Cancelled' }], details: {} } },
      ]);
      expect([run.status, run.activity]).toEqual(['aborted', undefined]);
      applyTaskLog(run, JSON.stringify(log[1]));
      expect(run.tools).toBe(2);
   });

   test('a foreground task answers in its own result, timed from its run stats', () => {
      const t = emptyTranscript();
      feed(t, [
         { type: 'tool_execution_start', toolCallId: 'f1', toolName: 'task', args: { prompt: 'Reply GAMMA', category: 'quick', task_summary: 'gamma', run_in_background: false } },
         {
            type: 'tool_execution_update',
            toolCallId: 'f1',
            partialResult: {
               content: [{ type: 'text', text: '↳ last: GAMMA' }],
               details: { task_id: 'st_g', status: 'running', resolved_model: { display: 'Haiku' }, progress: { activity: 'gamma · category:quick(haiku) · turn 3 (2 tools) · running' } },
            },
         },
      ]);
      const run = t.blocks[0];
      if (run?.kind !== 'tool') throw new Error('expected the task tool');
      expect(run.agents?.[0]).toMatchObject({ status: 'running', model: 'Haiku', activity: 'turn 3 (2 tools)' });
      applyEvent(t, {
         type: 'tool_execution_end',
         toolCallId: 'f1',
         isError: false,
         result: {
            content: [{ type: 'text', text: 'GAMMA\n\n[task_id: st_g - continue with task_send(to="st_g", message="...")]' }],
            details: { task_id: 'st_g', status: 'completed', run_stats: { runtime_ms: 5424, tool_calls: 2, total_tokens: 101895 } },
         },
      }, 9000);
      expect(run.agents).toEqual([
         { taskId: 'st_g', summary: 'gamma', status: 'done', category: 'quick', model: 'Haiku', prompt: 'Reply GAMMA', took: 5424, tools: 2, tokens: 101895, result: 'GAMMA' },
      ]);
   });

   test('a foreground batch shows one live row per child and each child keeps its own answer', () => {
      const t = emptyTranscript();
      const args = {
         run_in_background: false,
         tasks: [
            { prompt: 'Reply ALPHA', category: 'quick', task_summary: 'alpha' },
            { prompt: 'Reply BETA', category: 'quick', task_summary: 'beta' },
         ],
      };
      const item = (task_id: string, task_summary: string, status: string) => ({ task_id, task_summary, category: 'quick', resolved_model: { display: 'Haiku' }, status });
      feed(t, [
         { type: 'tool_execution_start', toolCallId: 'b1', toolName: 'task', args },
         {
            type: 'tool_execution_update',
            toolCallId: 'b1',
            partialResult: {
               content: [{ type: 'text', text: '1. alpha · running' }],
               details: {
                  status: 'running',
                  progress: { activity: 'alpha · category:quick(haiku) · turn 1 (1 tool) · running · 9 tok/s\nbeta · category:quick(haiku) · starting' },
                  items: [item('st_a', 'alpha', 'running'), item('st_b', 'beta', 'running')],
               },
            },
         },
      ]);
      const run = t.blocks[0];
      if (run?.kind !== 'tool') throw new Error('expected the task tool');
      expect(run.agents?.map(agent => [agent.summary, agent.status, agent.activity, agent.prompt])).toEqual([
         ['alpha', 'running', 'turn 1 (1 tool)', 'Reply ALPHA'],
         ['beta', 'running', 'starting', 'Reply BETA'],
      ]);

      applyEvent(t, {
         type: 'tool_execution_end',
         toolCallId: 'b1',
         isError: false,
         result: {
            content: [
               {
                  type: 'text',
                  text: 'Batch completed.\n1. st_a (completed): ALPHA\n\n[task_id: st_a - continue with task_send(to="st_a", message="...")]\n2. st_b (failed): no luck\n\n[task_id: st_b - continue with task_send(to="st_b", message="...")]',
               },
            ],
            details: { task_id: 'st_a', status: 'completed', items: [{ task_id: 'st_a', status: 'completed' }, { task_id: 'st_b', status: 'failed' }] },
         },
      }, 9000);
      expect(run.agents?.map(agent => [agent.summary, agent.model, agent.status, agent.activity, agent.result])).toEqual([
         ['alpha', 'Haiku', 'done', undefined, 'ALPHA'],
         ['beta', 'Haiku', 'failed', undefined, 'no luck'],
      ]);
   });
});

describe('applyUiRequest', () => {
   const ui = (fields: object): RpcEvent => ({ type: 'extension_ui_request', id: 'u1', ...fields });

   test('keeps status text without its colors and removes a cleared status', () => {
      const t = emptyTranscript();
      applyUiRequest(t, ui({ method: 'setStatus', statusKey: 'eni', statusText: '\u001b[1m AUTO \u001b[22m' }));
      expect(t.status.get('eni')).toBe('AUTO');
      applyUiRequest(t, ui({ method: 'setStatus', statusKey: 'eni', statusText: ' \u{1F512} \u2590 AUTO \u258C claude \u00a0\u00a0\u00a0\u200b' }));
      expect(t.status.get('eni')).toBe('\u{1F512} \u2590 AUTO \u258C claude');
      applyUiRequest(t, ui({ method: 'setStatus', statusKey: 'eni' }));
      expect(t.status.has('eni')).toBe(false);
   });

   test('opens a dialog for questions and never answers one on the person\'s behalf', () => {
      const t = emptyTranscript();
      applyUiRequest(t, ui({ method: 'select', title: 'Pick', options: ['x', 'y'] }));
      applyUiRequest(t, ui({ method: 'select', title: 'Pick', options: ['x', 'y'] }));
      expect(t.dialogs).toEqual([{ id: 'u1', method: 'select', title: 'Pick', options: ['x', 'y'], selected: 0 }]);
      applyUiRequest(t, { type: 'extension_ui_request', id: 'u2', method: 'select', title: 'Empty', options: [] });
      applyUiRequest(t, { type: 'extension_ui_request', id: 'u3', method: 'pickDate', title: 'When?', message: 'Pick a day', timeout: 30000 });
      expect(t.dialogs.slice(1)).toEqual([
         { id: 'u2', method: 'unsupported', title: 'Empty', message: 'omo offered no choices.', requested: 'select' },
         { id: 'u3', method: 'unsupported', title: 'When?', message: 'Pick a day', requested: 'pickDate' },
      ]);
   });

   test('keeps what a request it cannot show said: a notice for fire-and-forget, nothing auto-answered', () => {
      const t = emptyTranscript();
      applyUiRequest(t, ui({ method: 'notify', message: 'Saved', notifyType: 'info' }));
      applyUiRequest(t, ui({ method: 'setFooter', title: 'Footer', message: 'Build 42' }));
      applyUiRequest(t, ui({ method: 'notify', message: 'Pushed', notifyType: 'info' }));
      applyUiRequest(t, ui({ method: 'setFooter', title: 'Footer', message: 'Build 43', footerLines: ['main', 'clean'], progress: { done: 2, of: 5 } }));
      expect(t.dialogs).toEqual([]);
      expect(t.blocks.map(b => (b.kind === 'notice' ? b.text : b.kind))).toEqual([
         'Saved',
         'Pushed',
         'omo-tsp cannot show the setFooter request "Footer".\nBuild 43\nfooterLines: main | clean\nprogress: {"done":2,"of":5}',
      ]);
   });

   test('stores widgets, editor text and subagent cost from fire-and-forget UI requests', () => {
      const t = emptyTranscript();
      applyUiRequest(t, ui({ method: 'setWidget', widgetKey: 'plan', widgetLines: ['Plan ready', '2 steps'], widgetPlacement: 'belowEditor', widgetActions: [{ label: 'Run', command: '/plan run' }] }));
      applyUiRequest(t, ui({ method: 'set_editor_text', text: '/plan run' }));
      applyUiRequest(t, ui({ method: 'setSubagentCost', costUsd: 1.27 }));
      expect(t.widgets.get('plan')).toEqual({ key: 'plan', lines: ['Plan ready', '2 steps'], placement: 'belowEditor', actions: [{ label: 'Run', command: '/plan run' }] });
      expect(t.editorText).toBe('/plan run');
      expect(t.subagentCost).toBe(1.27);
      applyUiRequest(t, ui({ method: 'setWidget', widgetKey: 'plan' }));
      expect(t.widgets.has('plan')).toBe(false);
   });

   test('keeps dialog and lifecycle UI state as a deterministic snapshot', () => {
      const t = emptyTranscript();
      applyUiRequest(t, ui({ method: 'setWidget', widgetKey: 'phase4', widgetLines: ['Phase 4 fixture', 'Lifecycle events'], widgetPlacement: 'aboveEditor' }));
      applyUiRequest(t, ui({ method: 'set_editor_text', text: '/phase4-check' }));
      applyUiRequest(t, ui({ method: 'setSubagentCost', costUsd: 1.27 }));
      applyUiRequest(t, ui({ method: 'select', title: 'Pick', options: ['a', 'b'] }));
      expect({ widgets: [...t.widgets.values()], editorText: t.editorText, subagentCost: t.subagentCost, dialogs: t.dialogs }).toMatchSnapshot();
   });
});

describe('loadMessages', () => {
   test('rebuilds prompts, replies and finished tools from get_messages', () => {
      const t = emptyTranscript();
      loadMessages(t, {
         messages: [
            { role: 'custom', customType: 'environment-context', content: 'ignored' },
            { role: 'user', content: [{ type: 'text', text: 'run it' }] },
            { role: 'assistant', content: [{ type: 'toolCall', id: 't1', name: 'todo', arguments: { op: 'done' } }] },
            {
               role: 'toolResult',
               toolCallId: 't1',
               toolName: 'todo',
               isError: false,
               content: [{ type: 'text', text: 'ok' }],
               details: { phases: [{ name: 'P', tasks: [{ content: 'a', status: 'completed' }] }] },
            },
            { role: 'assistant', content: [{ type: 'text', text: 'DONE' }], stopReason: 'stop' },
         ],
      });
      expect(t.blocks.map(b => b.kind)).toEqual(['prompt', 'tool', 'reply']);
      expect(t.blocks[1]).toMatchObject({ kind: 'tool', status: 'done', output: 'ok' });
      expect(t.todo).toEqual([{ name: 'P', items: [{ text: 'a', status: 'done' }] }]);
   });

   test('restores tool output, details and elapsed time from persisted messages', () => {
      const t = emptyTranscript();
      loadMessages(t, {
         messages: [
            { role: 'assistant', timestamp: 1000, content: [{ type: 'toolCall', id: 'e1', name: 'edit', arguments: { path: 'src/a.ts' } }] },
            {
               role: 'toolResult',
               toolCallId: 'e1',
               toolName: 'edit',
               timestamp: 1350,
               isError: false,
               content: [{ type: 'text', text: 'Edited src/a.ts' }],
               details: { patch: '@@ -1,1 +1,1 @@\n-old\n+new\n' },
            },
         ],
      });
      expect(t.blocks[0]).toMatchObject({ kind: 'tool', output: 'Edited src/a.ts', took: 350 });
      expect(t.blocks[0]).toMatchObject({ details: { patch: '@@ -1,1 +1,1 @@\n-old\n+new\n' } });
   });

   test('restores a thought with its original duration when both timestamps are kept', () => {
      const t = emptyTranscript();
      loadMessages(t, {
         messages: [
            {
               role: 'assistant',
               content: [
                  { type: 'thinking', thinking: 'timed', startedAt: 1797849329766, endedAt: 1797849332787 },
                  { type: 'thinking', thinking: 'untimed', startedAt: 1797849329766 },
               ],
            },
         ],
      });
      const reply = t.blocks[0];
      expect(reply?.kind === 'reply' && reply.parts).toEqual([
         { type: 'thought', text: 'timed', live: false, at: 0, took: 3021 },
         { type: 'thought', text: 'untimed', live: false, at: 0 },
      ]);
   });

   describe('restored handoff blocks', () => {
      const replyParts = (...content: Record<string, unknown>[]) => {
         const t = emptyTranscript();
         loadMessages(t, { messages: [{ role: 'assistant', content }] });
         const reply = t.blocks[0];
         return reply?.kind === 'reply' ? reply.parts : [];
      };
      const claude = '**Ask:** fix it\n**For you:** It is fixed.\n**Now:** tests pass\n**Next:** push';

      test('folds the claude shape into its answer and a Handoff row', () => {
         expect(replyParts({ type: 'text', text: `Done.\n\n${claude}\n\nBye.` })).toEqual([
            { type: 'text', text: 'Done.\n\nIt is fixed.', live: false },
            { type: 'handoff', block: claude, now: 'tests pass', next: 'push', live: false },
            { type: 'text', text: 'Bye.', live: false },
         ]);
      });

      test('folds the gpt shape, with and without You need', () => {
         const withNeed = 'Shipped the fix. You need: to restart. Now: idle Next: nothing';
         expect(replyParts({ type: 'text', text: withNeed })).toEqual([
            { type: 'text', text: 'Shipped the fix. to restart.', live: false },
            { type: 'handoff', block: withNeed, now: 'idle', next: 'nothing', live: false },
         ]);
         const withoutNeed = 'Shipped the fix. You need: Now: idle Next: nothing';
         expect(replyParts({ type: 'text', text: withoutNeed })).toEqual([
            { type: 'text', text: 'Shipped the fix.', live: false },
            { type: 'handoff', block: withoutNeed, now: 'idle', next: 'nothing', live: false },
         ]);
      });

      test('folds each of several handoff blocks', () => {
         const second = '**Ask:** b\n**For you:** B.\n**Now:** n2\n**Next:** x2';
         expect(replyParts({ type: 'text', text: `${claude}\n\n${second}` })).toEqual([
            { type: 'text', text: 'It is fixed.', live: false },
            { type: 'handoff', block: claude, now: 'tests pass', next: 'push', live: false },
            { type: 'text', text: 'B.', live: false },
            { type: 'handoff', block: second, now: 'n2', next: 'x2', live: false },
         ]);
      });

      test('leaves fenced, plain and model-only paragraphs as written', () => {
         const fenced = `\`\`\`\n\n${claude}\n\n\`\`\``;
         expect(replyParts({ type: 'text', text: fenced })).toEqual([{ type: 'text', text: fenced, live: false }]);
         const plain = 'Now: we wait.\n\nNext: lunch.';
         expect(replyParts({ type: 'text', text: plain })).toEqual([{ type: 'text', text: plain, live: false }]);
         expect(replyParts({ type: 'text', text: claude, audience: 'model' })).toEqual([{ type: 'text', text: claude, live: false }]);
      });
   });

   test('restores !commands from persisted bashExecution messages', () => {
      const t = emptyTranscript();
      loadMessages(t, {
         messages: [
            { role: 'bashExecution', command: 'echo hi', output: 'hi\n', exitCode: 0, cancelled: false, truncated: false, timestamp: 1 },
            { role: 'bashExecution', command: 'pwd', output: '/w\n', exitCode: 0, cancelled: false, truncated: false, timestamp: 2, excludeFromContext: true },
         ],
      });
      expect(t.blocks.map(b => (b.kind === 'tool' ? [b.args.command, b.status, b.shell, b.output] : b.kind))).toEqual([
         ['echo hi', 'done', 'shared', 'hi\n'],
         ['pwd', 'done', 'hidden', '/w\n'],
      ]);
   });

   test('restores subagent statistics from a persisted task result', () => {
      const t = emptyTranscript();
      loadMessages(t, {
         messages: [
            { role: 'assistant', content: [{ type: 'toolCall', id: 'task1', name: 'task', arguments: { task_summary: 'Audit it' } }] },
            {
               role: 'toolResult',
               toolCallId: 'task1',
               toolName: 'task',
               isError: false,
               content: [{ type: 'text', text: 'completed' }],
               details: {
                  task_id: 'st_1',
                  status: 'completed',
                  task_summary: 'Audit it',
                  category: 'quick',
                  duration_ms: 1200,
                  resolved_model: { display: 'Haiku' },
                  run_stats: { tool_calls: 3, total_tokens: 9000 },
               },
            },
         ],
      });
      expect(t.blocks[0]).toMatchObject({ agents: [{ status: 'done', took: 1200, tools: 3, tokens: 9000 }] });
   });
});
