import { describe, expect, test, vi } from 'bun:test';
import { Tree, type Node } from '@stencil-hq/tern';
import { DONE_REF, fleetItems, trayAction, type TrayHost, type TrayState } from '../src/fleet.ts';
import type { RpcEvent } from '../src/rpc.ts';
import { changesStats, debounced } from '../src/stats.ts';
import { loadFastMode, modelChangeCancelled, resyncModel, switchModel, switchThinking, type SwitchRpc } from '../src/switch.ts';
import { applyEvent, applySessionStats, applyUiRequest, emptyTranscript, type Transcript } from '../src/transcript.ts';
import { view, type ViewState } from '../src/view.ts';

const ev = (event: object): RpcEvent => event as RpcEvent;
const notices = (t: Transcript): string[] => t.blocks.flatMap(b => (b.kind === 'notice' ? [b.text] : []));
const trayState = (extra: Partial<TrayState> = {}): TrayState => ({ dismissed: new Set(), focus: 0, tape: false, ...extra });
const render = (transcript: Transcript, extra: Partial<ViewState> = {}) => {
   const v = view({ transcript, draft: { text: '', cursor: 0, images: [] }, ready: true, now: 10_000, cwd: '/work', blobOf: () => 'blob', ...extra });
   const json = (region: string, node: Node | null): string => (node ? JSON.stringify(new Tree(region, node)) : '');
   return { main: json('main', v.main), dock: json('dock', v.dock) };
};

/** The `jobs` scenario's widget from test/fixtures/fake-omo.ts. */
const jobWidget = ev({
   type: 'extension_event',
   name: 'job_widget_state',
   data: {
      v: 1,
      jobs: [
         {
            id: 'bash_1',
            kind: 'bash',
            state: 'live',
            updatedAtMs: 1000,
            view: {
               title: 'Dev server',
               headline: { text: '3', label: 'reloads' },
               stage: 'watching src/',
               blocks: [
                  { kind: 'meter', label: 'build', value: 0.6, text: '6 / 10' },
                  { kind: 'spark', label: 'reload ms', values: [120, 80, 95, 60] },
                  { kind: 'stat', label: 'errors', text: '0' },
                  { kind: 'hologram', label: 'ignored' },
               ],
               lines: ['[vite] page reload src/main.ts'],
            },
         },
      ],
   },
});

const agentsDone = (t: Transcript): void => {
   t.blocks.push({ kind: 'tool', id: 'call-1', name: 'task', args: {}, status: 'done', output: '', at: 500, agents: [
      { taskId: 'st_a', name: 'alpha', summary: 'alpha', status: 'done', took: 1000 },
      { taskId: 'st_b', name: 'beta', summary: 'beta', status: 'done', took: 2000 },
      { taskId: 'st_c', name: 'gamma', summary: 'gamma', status: 'failed', result: 'boom' },
   ] });
};

describe('#3 job widgets in the tray peek', () => {
   test('keep the stage, drawable blocks and lines', () => {
      const t = emptyTranscript();
      applyEvent(t, jobWidget, 1000);
      const job = t.jobs.get('bash_1');
      expect(job?.stage).toBe('watching src/');
      expect(job?.blocks?.map(block => block.kind)).toEqual(['meter', 'spark', 'stat']);
      expect(job?.lines).toEqual(['[vite] page reload src/main.ts']);
      expect(fleetItems(t, new Set())[0]?.widget?.stage).toBe('watching src/');
   });

   test('the job card has an Output button and the peek shows the widget and omp.tray.out', () => {
      const t = emptyTranscript();
      applyEvent(t, jobWidget, 1000);
      const closed = render(t, { tray: trayState() }).dock;
      expect(closed).toContain('"text":"Output"');
      expect(closed).toContain('tray.thread=bash_1');
      expect(closed).not.toContain('omp.tray.out');
      const dock = render(t, { tray: trayState({ peek: 'bash_1' }) }).dock;
      expect(dock).toContain('"role":"omp.tray.stage"');
      expect(dock).toContain('"role":"omp.tray.meter"');
      expect(dock).toContain('"kind":"spark"');
      expect(dock).toContain('errors 0');
      expect(dock).toContain('"role":"omp.tray.out"');
      expect(dock).toContain('[vite] page reload src/main.ts');
   });

   test('a widget omo gives up (`skipped`) takes its last output with it, not the job', () => {
      const t = emptyTranscript();
      const widget = (job: object) => ev({ type: 'extension_event', name: 'job_widget_state', data: { v: 1, sessionId: 's', jobs: [{ id: 'bash_1', kind: 'bash', updatedAtMs: 1000, ...job }] } });
      applyEvent(t, ev({ type: 'background_set', items: [{ kind: 'bash_session', id: 'bash_1', description: 'ticker', startedAtMs: 500 }] }), 500);
      applyEvent(t, widget({ state: 'pending', view: { title: 'ticker', stage: 'tick 9', blocks: [], lines: 9 } }), 1000);
      expect(fleetItems(t, new Set())[0]?.doing).toBe('tick 9');
      applyEvent(t, widget({ state: 'skipped' }), 1500);
      expect(fleetItems(t, new Set())[0]).toMatchObject({ doing: 'ticker', status: 'running' });
      expect(fleetItems(t, new Set())[0]?.widget).toBeUndefined();
   });

   test('tray.thread on a job opens its closer look', () => {
      const t = emptyTranscript();
      applyEvent(t, jobWidget, 1000);
      const shown: string[] = [];
      trayAction({ tray: trayState(), transcript: t, show: ref => shown.push(ref), stop: () => {}, openAgents: () => {} }, 'tray.thread=bash_1', undefined);
      expect(shown).toEqual(['bash_1']);
   });
});

describe('#4 optimistic model switches', () => {
   const rpc = (fail: Partial<Record<'setModel' | 'setThinkingLevel', string>>, state: unknown = { model: { provider: 'rm', id: 'opus', name: 'Opus' }, thinkingLevel: 'high' }): SwitchRpc & { calls: string[] } => {
      const calls: string[] = [];
      const run = (name: 'setModel' | 'setThinkingLevel', arg: string) => {
         calls.push(`${name} ${arg}`);
         return fail[name] ? Promise.reject(new Error(fail[name])) : Promise.resolve(undefined);
      };
      return { calls, setModel: (_p, id) => run('setModel', id), setThinkingLevel: level => run('setThinkingLevel', level), getState: () => Promise.resolve(state) };
   };
   const start = (): Transcript => Object.assign(emptyTranscript(), { model: { provider: 'rm', id: 'opus', name: 'Opus' }, thinking: 'high' });

   test('a refused model switch restores the model and level omo runs', async () => {
      const t = start();
      const omo = rpc({ setModel: 'model not available' });
      const pending = switchModel(t, omo, { provider: 'rm', id: 'mini', name: 'Mini' }, 'low');
      expect(t.model?.id).toBe('mini');
      await pending;
      expect(t.model?.id).toBe('opus');
      expect(t.thinking).toBe('high');
      expect(omo.calls).toEqual(['setModel mini']);
      expect(notices(t)).toEqual(['Switching the model failed: model not available']);
   });

   test('a refused level after the switch reads omo state back', async () => {
      const t = start();
      await switchModel(t, rpc({ setThinkingLevel: 'unsupported' }, { model: { provider: 'rm', id: 'mini' }, thinkingLevel: 'medium' }), { provider: 'rm', id: 'mini' }, 'max');
      expect(t.model?.id).toBe('mini');
      expect(t.thinking).toBe('medium');
   });

   test('a refused thinking level goes back', async () => {
      const t = start();
      await switchThinking(t, rpc({ setThinkingLevel: 'no' }, null), 'max');
      expect(t.thinking).toBe('high');
      await switchThinking(t, rpc({}), 'low');
      expect(t.thinking).toBe('low');
   });

   test('model_change_cancelled says why and the state is read again', async () => {
      const t = start();
      t.model = { provider: 'rm', id: 'mini' };
      modelChangeCancelled(t, { type: 'model_change_cancelled', reason: 'context-budget' });
      modelChangeCancelled(t, { type: 'model_change_cancelled', reason: 'error', detail: 'auth expired' });
      expect(notices(t)).toEqual(['The model switch did not apply: the conversation does not fit the new model’s context.', 'The model switch did not apply: it failed (auth expired).']);
      expect(t.blocks.at(-1)).toMatchObject({ tone: 'error' });
      await resyncModel(t, rpc({}));
      expect(t.model?.id).toBe('opus');
   });
});

describe('#5 session stats during a turn', () => {
   test('an assistant message_end refreshes the stats, debounced', () => {
      vi.useFakeTimers();
      expect(changesStats(ev({ type: 'message_end', message: { role: 'assistant' } }))).toBe(true);
      expect(changesStats(ev({ type: 'message_end', message: { role: 'user' } }))).toBe(false);
      expect(changesStats(ev({ type: 'agent_settled' }))).toBe(true);
      expect(changesStats(ev({ type: 'message_update' }))).toBe(false);
      const t = emptyTranscript();
      let reads = 0;
      const stats = debounced(() => {
         reads++;
         applySessionStats(t, { contextUsage: { tokens: 50_000, contextWindow: 200_000 }, cost: 0.12 });
      }, 10);
      stats.request();
      stats.request();
      expect(reads).toBe(0);
      vi.advanceTimersByTime(20);
      expect(reads).toBe(1);
      expect(t.stats).toEqual({ contextTokens: 50_000, contextWindow: 200_000, cost: 0.12 });
      stats.request();
      stats.now();
      vi.advanceTimersByTime(20);
      expect(reads).toBe(2);
      vi.useRealTimers();
   });
});

describe('#6 quick additions', () => {
   test('skill_invocation shows the skills as one muted notice', () => {
      const t = emptyTranscript();
      applyEvent(t, ev({ type: 'skill_invocation', skills: [{ name: 'debugging', syntax: 'dollar' }, { name: 'review', syntax: 'slash' }] }), 0);
      applyEvent(t, ev({ type: 'skill_invocation', skills: [{ name: 'git' }] }), 0);
      expect(notices(t)).toEqual(['Skills: debugging (dollar), review (slash)', 'Skill: git']);
      expect(t.blocks[0]).toMatchObject({ tone: 'info' });
   });

   test('message_end handoffs fold the block into a Handoff row and keep the answer', () => {
      const t = emptyTranscript();
      const block = 'Ask: fix the login redirect - wanted: users land on the dashboard. For you: the redirect reads the saved path. Now: Report the fix. Next: Open the PR.';
      applyEvent(t, ev({ type: 'message_start', message: { role: 'assistant' } }), 0);
      applyEvent(t, ev({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: `Fixed it.\n\n${block}` } }), 0);
      applyEvent(t, ev({ type: 'message_end', message: { role: 'assistant' }, handoffs: [{ shape: 'claude', block, answer: 'the redirect reads the saved path.', now: 'Report the fix.', next: 'Open the PR.', contentIndex: 0 }] }), 0);
      const reply = t.blocks[0];
      expect(reply?.kind === 'reply' && reply.parts).toEqual([
         { type: 'text', text: 'Fixed it.\n\nthe redirect reads the saved path.', live: false },
         { type: 'handoff', block, now: 'Report the fix.', next: 'Open the PR.', live: false },
      ]);
      const main = render(t).main;
      expect(main).toContain('"role":"omp.handoff"');
      expect(main).toContain('Handoff · now: Report the fix. · next: Open the PR.');
      expect(main).toContain('"collapsed":true');
   });

   test('a question that times out or is cancelled leaves a notice', () => {
      const t = emptyTranscript();
      applyUiRequest(t, ev({ type: 'extension_ui_request', id: 'q1', method: 'question', title: 'Pick a DB', questions: [{ id: 'a', question: 'Which?', options: [{ label: 'PG' }] }] }));
      applyUiRequest(t, ev({ type: 'extension_ui_request', id: 'q2', method: 'question', questions: [{ id: 'a', question: 'Which?', options: [{ label: 'PG' }] }] }));
      applyUiRequest(t, ev({ type: 'extension_ui_request', id: 'q3', method: 'question', questions: [{ id: 'a', question: 'Which?', options: [{ label: 'PG' }] }] }));
      applyEvent(t, ev({ type: 'question_resolved', id: 'q1', outcome: 'timed_out' }), 0);
      applyEvent(t, ev({ type: 'question_resolved', id: 'q2', outcome: 'cancelled' }), 0);
      applyEvent(t, ev({ type: 'question_resolved', id: 'q3', outcome: 'answered' }), 0);
      applyEvent(t, ev({ type: 'question_resolved', id: 'gone', outcome: 'cancelled' }), 0);
      expect(t.dialogs).toEqual([]);
      expect(notices(t)).toEqual(['The question "Pick a DB" timed out without an answer.', 'The question was cancelled without an answer.']);
   });

   test('a session loads without waiting on get_fast_mode', async () => {
      const t = emptyTranscript();
      let redraws = 0;
      // An omo that never answers get_fast_mode must not hold the load.
      loadFastMode(t, {}, { getFastMode: () => new Promise(() => {}) }, () => redraws++);
      expect(t.fastMode).toBeUndefined();
      loadFastMode(t, { fastMode: true }, { getFastMode: () => Promise.reject(new Error('unused')) }, () => redraws++);
      expect(t.fastMode).toBe(true);
      const reply = Promise.resolve({ enabled: true });
      loadFastMode(t, {}, { getFastMode: () => reply }, () => redraws++);
      expect(t.fastMode).toBeUndefined();
      await reply;
      await Promise.resolve();
      expect(t.fastMode).toBe(true);
      expect(redraws).toBe(1);
   });

   test('fast mode shows beside the model and follows service_tier_changed', () => {
      const t = Object.assign(emptyTranscript(), { model: { provider: 'openai', id: 'gpt' } });
      expect(render(t).dock).not.toContain('omp.composer.model.fast');
      applyEvent(t, ev({ type: 'service_tier_changed', tier: 'priority', fastMode: true }), 0);
      expect(render(t).dock).toContain('"role":"omp.composer.model.fast"');
      applyEvent(t, ev({ type: 'service_tier_changed', fastMode: false }), 0);
      expect(t.fastMode).toBe(false);
   });
});

describe('#7 the done card', () => {
   test('finished items group into one done card; failed ones keep their own', () => {
      const t = emptyTranscript();
      agentsDone(t);
      const dock = render(t, { tray: trayState() }).dock;
      expect(dock).toContain('"item":"done","ref":"done","status":"done","count":2');
      expect(dock).toContain('"ref":"st_c"');
      expect(dock).not.toContain('"ref":"st_a"');
      expect(dock).not.toContain('omp.tray.done.item');
      // Fleet lists (/agents, the Tape) keep every item.
      expect(fleetItems(t, new Set()).map(item => item.ref)).toEqual(['st_c', 'st_a', 'st_b']);
   });

   test('its closer look lists each finished item, which opens it', () => {
      const t = emptyTranscript();
      agentsDone(t);
      const tray = trayState();
      const shown: string[] = [];
      const host: TrayHost = { tray, transcript: t, show: ref => shown.push(ref), stop: () => {}, openAgents: () => {} };
      trayAction(host, 'tray.open', DONE_REF);
      expect(tray.peek).toBe(DONE_REF);
      const dock = render(t, { tray }).dock;
      expect(dock).toContain('"role":"omp.tray.done"');
      expect(new Set(dock.match(/"role":"omp\.tray\.done\.item","ref":"[^"]+"/g))).toEqual(
         new Set(['"role":"omp.tray.done.item","ref":"st_a"', '"role":"omp.tray.done.item","ref":"st_b"'])
      );
      expect(dock).toContain('"click":"tray.open=st_b"');
      trayAction(host, 'tray.open=st_b', undefined);
      expect(shown).toEqual(['st_b']);
   });

   test('a finished job keeps its own card, Output and peek beside the done card', () => {
      const t = emptyTranscript();
      agentsDone(t);
      applyEvent(t, jobWidget, 1000);
      applyEvent(t, ev({ type: 'extension_event', name: 'job_widget_state', data: { v: 1, jobs: [{ id: 'bash_1', kind: 'bash', state: 'done', updatedAtMs: 3000, view: { title: 'Dev server' } }] } }), 3000);
      const tray = trayState();
      const dock = render(t, { tray }).dock;
      expect(dock).toContain('"item":"done","ref":"done","status":"done","count":2');
      expect(dock).toContain('"item":"job","ref":"bash_1","status":"done"');
      expect(dock).toContain('tray.thread=bash_1');
      // Opening the finished job, as showFleetItem does, renders its closer look with the output.
      const host: TrayHost = { tray, transcript: t, show: ref => (tray.peek = ref), stop: () => {}, openAgents: () => {} };
      trayAction(host, 'tray.thread=bash_1', undefined);
      const peeked = render(t, { tray }).dock;
      expect(peeked).toContain('"peek":"bash_1"');
      expect(peeked).toContain('"role":"omp.tray.out"');
      expect(peeked).toContain('[vite] page reload src/main.ts');
      // Dismissing the done card leaves the finished job.
      trayAction(host, 'tray.dismiss', DONE_REF);
      expect([...tray.dismissed]).toEqual(['st_a', 'st_b']);
   });

   test('dismissing the done card dismisses every finished item', () => {
      const t = emptyTranscript();
      agentsDone(t);
      const tray = trayState({ peek: DONE_REF });
      trayAction({ tray, transcript: t, show: () => {}, stop: () => {}, openAgents: () => {} }, 'tray.dismiss', DONE_REF);
      expect([...tray.dismissed]).toEqual(['st_a', 'st_b']);
      expect(tray.peek).toBeUndefined();
      expect(render(t, { tray }).dock).not.toContain('"item":"done"');
   });
});

describe('#8 tray.retry', () => {
   test('a failed lane says omo cannot retry it from here; others do nothing', () => {
      const t = emptyTranscript();
      agentsDone(t);
      const host: TrayHost = { tray: trayState(), transcript: t, show: () => {}, stop: () => {}, openAgents: () => {} };
      trayAction(host, 'tray.retry', 'st_c');
      trayAction(host, 'tray.retry', 'st_a');
      expect(notices(t)).toEqual(['omo has no command to retry gamma (st_c) from here; ask omo to run it again.']);
      expect(t.blocks.at(-1)).toMatchObject({ tone: 'warning' });
   });
});
