import { describe, expect, test } from 'bun:test';
import { mkdtemp, rm, utimes } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { Tree, type Node } from '@stencil-hq/tern';
import { parseLocal, showsSomething } from '../src/commands.ts';
import { fleetAction, fleetItems, type TrayState } from '../src/fleet.ts';
import type { RpcEvent } from '../src/rpc.ts';
import { agentDirOf, listSessions } from '../src/sessions.ts';
import { applyEvent, emptyTranscript, type Block, type Transcript } from '../src/transcript.ts';
import { view, type ViewState } from '../src/view.ts';

const ev = (event: object): RpcEvent => event as RpcEvent;
const trayState = (extra: Partial<TrayState> = {}): TrayState => ({ dismissed: new Set(), focus: 0, tape: false, ...extra });
const render = (transcript: Transcript, extra: Partial<ViewState> = {}) =>
   view({ transcript, draft: { text: '', cursor: 0, images: [] }, ready: true, now: 10_000, cwd: '/work', blobOf: () => 'blob', ...extra });
const json = (region: 'main' | 'dock' | 'layer', node: Node | null): string =>
   node ? JSON.stringify(new Tree(region, node)) : '';

describe('background jobs', () => {
   test('fold the background set and job widgets; a job that leaves the set is done', () => {
      const t = emptyTranscript();
      applyEvent(t, ev({ type: 'background_set', items: [{ kind: 'bash_session', id: 'bash_1', description: 'npm run dev', startedAtMs: 1000 }, { kind: 'eval_cell', id: 'cell_1', description: 'Read inputs', startedAtMs: 2000 }] }), 3000);
      applyEvent(t, ev({ type: 'extension_event', name: 'job_widget_state', data: { v: 1, jobs: [
         { id: 'bash_1', kind: 'bash', state: 'live', updatedAtMs: 3500, view: { title: 'Dev server', headline: { text: '3', label: 'reloads' } } },
         { id: 'st_x', kind: 'task', state: 'live', view: { title: 'a subagent' } },
      ] } }), 3500);
      applyEvent(t, ev({ type: 'extension_event', name: 'job_widget_state', data: { v: 2, jobs: [{ id: 'bash_9', kind: 'bash', state: 'live' }] } }), 3600);
      expect([...t.jobs.values()]).toEqual([
         { id: 'bash_1', kind: 'bash', title: 'Dev server', status: 'running', startedAt: 1000, headline: '3 reloads' },
         { id: 'cell_1', kind: 'eval', title: 'Read inputs', status: 'running', startedAt: 2000 },
      ]);
      applyEvent(t, ev({ type: 'background_set', items: [{ kind: 'bash_session', id: 'bash_1', description: 'npm run dev', startedAtMs: 1000 }] }), 4000);
      expect(t.jobs.get('cell_1')).toMatchObject({ status: 'done', endedAt: 4000 });
      expect(t.jobs.get('bash_1')?.status).toBe('running');
   });

   test('show as job lines, tray cards and Tape lanes', () => {
      const t = emptyTranscript();
      applyEvent(t, ev({ type: 'background_set', items: [{ kind: 'bash_session', id: 'bash_1', description: 'npm run dev', startedAtMs: 1000 }] }), 2000);
      t.blocks.push({ kind: 'tool', id: 'call-1', name: 'task', args: {}, status: 'done', output: '', at: 500, agents: [{ taskId: 'st_a', summary: 'alpha', status: 'done', took: 1500 }] });
      const v = render(t, { tray: trayState({ tape: true }), jobs: true });
      const dock = json('dock', v.dock);
      expect(dock).toContain('"role":"omp.hud.jobs"');
      expect(dock).toContain('"role":"omp.hud.job.name"');
      expect(dock).toContain('"item":"job"');
      expect(dock).toContain('"item":"agent"');
      const layer = json('layer', v.layer);
      expect(layer).toContain('"role":"omp.overlay.tape"');
      expect(layer).toContain('"id":"layer.tape.tape"');
      expect(layer).toContain('"start":500');
      // A finished agent's span closes at its end; a running job's stays open to `now`.
      expect(layer).toContain('"t0":500,"t1":2000,"state":"ok"');
      expect(layer).toMatch(/"t0":1000,"state":"run"/);
      expect(json('dock', render(t, { tray: trayState(), jobs: false }).dock)).not.toContain('omp.hud.jobs');
      expect(fleetItems(t, new Set(['st_a', 'bash_1'])).map(item => item.ref)).toEqual(['bash_1']);
   });
});

describe('fleet actions', () => {
   test('Tern splits act=value, while a combined act still works', () => {
      expect(fleetAction('tray.thread', 'st_a')).toEqual({ name: 'tray.thread', ref: 'st_a' });
      expect(fleetAction('tray.kill', 'st_a')).toEqual({ name: 'tray.kill', ref: 'st_a' });
      expect(fleetAction('tray.kill=st_a', undefined)).toEqual({ name: 'tray.kill', ref: 'st_a' });
      expect(fleetAction('fleet.tape', 'on')).toEqual({ name: 'fleet.tape', ref: 'on' });
   });

   test('a subagent card uses the task name omo reports', () => {
      const t = emptyTranscript();
      applyEvent(t, ev({ type: 'tool_execution_start', toolCallId: 'c1', toolName: 'task', args: { run_in_background: true } }), 1);
      applyEvent(
         t,
         ev({
            type: 'tool_execution_end',
            toolCallId: 'c1',
            toolName: 'task',
            result: {
               content: [{ type: 'text', text: 'started' }],
               details: { task_id: 'st_a', status: 'running', name: 'r20-notices', task_summary: 'Research notices', category: 'quick', resolved_model: { display: 'Claude Haiku 5.5' } },
            },
         }),
         2
      );
      expect(fleetItems(t, new Set())[0]).toMatchObject({ name: 'r20-notices', ref: 'st_a', doing: 'Research notices' });
      expect(JSON.stringify(new Tree('main', render(t).main))).toContain('"name":"r20-notices"');
   });
});

describe('fleet dedupe', () => {
   test('one card per ref: a newer run with the same task id replaces the older one', () => {
      const t = emptyTranscript();
      t.blocks.push(
         { kind: 'tool', id: 'old', name: 'task', args: {}, status: 'done', output: '', at: 100, agents: [{ taskId: 'st_a', summary: 'old run', status: 'done' }] },
         { kind: 'tool', id: 'new', name: 'task', args: {}, status: 'done', output: '', at: 200, agents: [{ taskId: 'st_a', summary: 'new run', status: 'running' }] }
      );
      const items = fleetItems(t, new Set());
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({ ref: 'st_a', doing: 'new run', status: 'running', blockId: 'new' });
      // The tray has one key per card, so Tern's view builder does not reject duplicate child keys.
      expect(() => new Tree('dock', render(t, { tray: trayState() }).dock)).not.toThrow();
   });
});

describe('extension command output', () => {
   test('only what the person sees counts as a command showing something', () => {
      // Recorded from omo 5.1.149: `/hooks` → command_invocation, notify, then the prompt response.
      expect(showsSomething(ev({ type: 'extension_ui_request', method: 'notify', message: 'hooks' }))).toBe(true);
      expect(showsSomething(ev({ type: 'extension_ui_request', method: 'setWidget' }))).toBe(true);
      expect(showsSomething(ev({ type: 'message_start' }))).toBe(true);
      expect(showsSomething(ev({ type: 'extension_ui_request', method: 'setStatus' }))).toBe(false);
      expect(showsSomething(ev({ type: 'loaded_surfaces_changed' }))).toBe(false);
      expect(showsSomething(ev({ type: 'queue_update' }))).toBe(false);
   });

   test('/agents is a local command', () => {
      expect(parseLocal('/agents', [])).toEqual({ name: 'agents' });
   });
});

describe('diagnostics', () => {
   test('mirror omo notices for lost and degraded session continuity, the disabled one once', () => {
      const t = emptyTranscript();
      const end = (diagnostics: object[]) => {
         applyEvent(t, ev({ type: 'message_start', message: { role: 'assistant' } }), 0);
         applyEvent(t, ev({ type: 'message_end', message: { role: 'assistant', stopReason: 'stop', content: [{ type: 'text', text: 'ok' }], diagnostics } }), 1);
      };
      end([{ type: 'claude_sdk_oauth_resume_fallback', details: {} }, { type: 'claude_sdk_oauth_session_continuity', details: { kind: 'flatten', reason: 'tool_mismatch' } }]);
      end([{ type: 'claude_sdk_oauth_session_continuity', details: { kind: 'disabled', reason: 'resume_mode_off' } }, { type: 'claude_sdk_oauth_session_continuity', details: { kind: 'resumed' } }]);
      end([{ type: 'claude_sdk_oauth_session_continuity', details: { kind: 'disabled' } }]);
      expect(t.blocks.flatMap(b => (b.kind === 'notice' ? [b.text] : []))).toEqual([
         'Session continuity lost - resume failed, resent the full conversation',
         'Session continuity degraded (tool_mismatch)',
         'Session continuity disabled (resumeMode: off) - resending the conversation each turn',
      ]);
   });
});

describe('block node cache', () => {
   test('reuses a settled block node until what it shows changes', () => {
      const t = emptyTranscript();
      const reply: Block = { kind: 'reply', id: 'r', parts: [{ type: 'text', text: 'hi', live: false }], interrupted: false };
      t.blocks.push(reply);
      const first = render(t).main.children[0];
      expect(render(t).main.children[0]).toBe(first);
      if (reply.kind === 'reply') reply.error = 'boom';
      expect(render(t).main.children[0]).not.toBe(first);
   });
});

describe('sessions', () => {
   test('list by last activity and read a late rename from the end of a long file', async () => {
      const dir = await mkdtemp(join(tmpdir(), 'omo-tsp-sessions-'));
      const line = (entry: object): string => JSON.stringify(entry);
      try {
         const long = join(dir, 'long.jsonl');
         await Bun.write(long, [
            line({ type: 'session', id: 'long', timestamp: '2026-12-01T00:00:00.000Z' }),
            line({ type: 'message', message: { role: 'user', content: 'start' } }),
            line({ type: 'custom', data: 'x'.repeat(300 * 1024) }),
            line({ type: 'session_info', name: 'late name' }),
         ].join('\n'));
         const fresh = join(dir, 'fresh.jsonl');
         await Bun.write(fresh, line({ type: 'session', id: 'fresh', timestamp: '2026-12-07T00:00:00.000Z' }));
         await utimes(fresh, new Date('2026-12-07T00:00:00Z'), new Date('2026-12-07T00:00:00Z'));
         await utimes(long, new Date('2026-12-20T00:00:00Z'), new Date('2026-12-20T00:00:00Z'));
         const sessions = await listSessions(dir);
         expect(sessions.map(s => s.id)).toEqual(['long', 'fresh']);
         expect(sessions[0]).toMatchObject({ name: 'late name', firstPrompt: 'start', modified: Date.parse('2026-12-20T00:00:00Z') });
      } finally {
         await rm(dir, { recursive: true, force: true });
      }
   });

   test('find the agent folder above the sessions folder', () => {
      expect(agentDirOf('/home/u/.omo/agent/sessions/--w--/2026.jsonl')).toBe('/home/u/.omo/agent');
      expect(agentDirOf(undefined)).toBe(join(homedir(), '.omo', 'agent'));
   });
});
