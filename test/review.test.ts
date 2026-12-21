import { describe, expect, test } from 'bun:test';
import { Tree } from '@stencil-hq/tern';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { commandsAfter, showsSomething, widgetCommand } from '../src/commands.ts';
import { tokenRange, commandToken, pickerNode, commandPicker } from '../src/picker.ts';
import { pickChoice, questionAnswers, questionDialog, parseQuestions, setPicked, setQuestionStep, shownAnswers } from '../src/questions.ts';
import { childEnv, clientInfo, mergeCapabilities, OmoRpc } from '../src/rpc.ts';
import type { RpcEvent } from '../src/rpc.ts';
import { applyEvent, applyTaskLog, applyUiRequest, emptyTranscript, loadMessages, shellBlock, type AgentRun, type Block, type Transcript } from '../src/transcript.ts';
import { COMPOSER_ID, settleKey, view, type ViewState } from '../src/view.ts';
import { fleetItems, type TrayState } from '../src/fleet.ts';

const trayState = (extra: Partial<TrayState> = {}): TrayState => ({ dismissed: new Set(), focus: 0, tape: false, ...extra });

const ev = (event: object): RpcEvent => event as RpcEvent;
const notices = (t: Transcript): string[] => t.blocks.flatMap(b => (b.kind === 'notice' ? [b.text] : []));
const render = (transcript: Transcript, extra: Partial<ViewState> = {}) => {
   const v = view({ transcript, draft: { text: '', cursor: 0, images: [] }, ready: true, now: 5000, cwd: '/work', blobOf: () => 'blob', ...extra });
   return { main: JSON.stringify(new Tree('main', v.main)), dock: JSON.stringify(new Tree('dock', v.dock)), layer: v.layer };
};

describe('client capabilities', () => {
   test('adds omo-tsp capabilities to any the parent already advertised', () => {
      expect(mergeCapabilities('extension_events, question', ['grant_select', 'question'])).toBe('extension_events,question,grant_select');
      expect(mergeCapabilities(undefined, ['question'])).toBe('question');
      const env = childEnv({ OMO_RPC_CLIENT_CAPABILITIES: 'inline_html' });
      expect(env.OMO_RPC_CLIENT_CAPABILITIES).toBe('inline_html,grant_select,question,extension_events,background_set');
      expect(env.SENPI_RPC_CLIENT_CAPABILITIES).toBe('grant_select,question,extension_events,background_set');
   });

   test('set_client_info declares interactive_user and keeps every advertised capability', () => {
      const info = clientInfo({ OMO_RPC_CLIENT_CAPABILITIES: 'inline_html, question', SENPI_RPC_CLIENT_CAPABILITIES: 'kitty_graphics' }, 97);
      expect(info).toEqual({
         type: 'set_client_info',
         width: 97,
         capabilities: ['kitty_graphics', 'inline_html', 'question', 'grant_select', 'extension_events', 'background_set', 'interactive_user'],
      });
   });

   test('OmoRpc.start sends set_client_info before any other command', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'omo-tsp-'));
      const record = join(dir, 'record.jsonl');
      const saved = { record: process.env.FAKE_OMO_RECORD, caps: process.env.OMO_RPC_CLIENT_CAPABILITIES };
      process.env.FAKE_OMO_RECORD = record;
      process.env.OMO_RPC_CLIENT_CAPABILITIES = 'inline_html';
      try {
         const rpc = await OmoRpc.start('test/fixtures/fake-omo.ts', [], process.cwd());
         await rpc.getState();
         rpc.dispose();
         const [first, second] = readFileSync(record, 'utf8').trim().split('\n').map(line => JSON.parse(line));
         expect(first.type).toBe('set_client_info');
         expect(typeof first.width).toBe('number');
         expect(first.capabilities).toEqual(['inline_html', 'grant_select', 'question', 'extension_events', 'background_set', 'interactive_user']);
         expect(second.type).toBe('get_state');
      } finally {
         for (const [name, value] of [['FAKE_OMO_RECORD', saved.record], ['OMO_RPC_CLIENT_CAPABILITIES', saved.caps]] as const)
            if (value === undefined) delete process.env[name];
            else process.env[name] = value;
         rmSync(dir, { recursive: true, force: true });
      }
   });
});

describe('commands cache', () => {
   test('commands_changed replaces the list, loaded_surfaces_changed drops it, other events keep it', () => {
      const cached = { commands: [{ name: 'old' }] };
      expect(commandsAfter(ev({ type: 'commands_changed', commands: [{ name: 'new' }] }), cached)).toEqual({ commands: [{ name: 'new' }] });
      expect(commandsAfter(ev({ type: 'loaded_surfaces_changed' }), cached)).toBeUndefined();
      expect(commandsAfter(ev({ type: 'agent_start' }), cached)).toBe(cached);
   });
});

describe('inline picker anchor', () => {
   test('covers only the token under the cursor, without its sigil', () => {
      const text = 'please look at @src/ma';
      const token = commandToken(text, text.length);
      expect(token?.kind).toBe('file');
      expect(tokenRange(token!)).toEqual({ from: 16, to: text.length });
      expect(text.slice(16)).toBe('src/ma');
      const path = commandToken('cat ./sr', 8, true);
      expect(tokenRange(path!)).toEqual({ from: 4, to: 8 });
      const node = JSON.stringify(new Tree('layer', pickerNode(commandPicker({ commands: [] }, commandToken('/mo', 3)!), COMPOSER_ID)));
      expect(node).toContain('"query":{"from":1,"to":3}');
   });
});

describe('questions', () => {
   const raw = [
      { id: 'db', header: 'Database', question: 'Which database?', options: [{ label: 'PostgreSQL', description: 'Relational' }, { label: 'SQLite' }], multiSelect: false },
      { id: 'parts', header: 'Parts', question: 'Which parts?', options: [{ label: 'API' }, { label: 'UI' }], multiSelect: true },
      { header: 'no id' },
   ];

   test('folds a question request into a dialog and its answers into omo response shape', () => {
      const t = emptyTranscript();
      applyUiRequest(t, ev({ type: 'extension_ui_request', id: 'q1', method: 'question', questions: raw }));
      const dialog = t.dialogs[0];
      if (dialog?.method !== 'question') throw new Error('no question dialog');
      expect(dialog.questions.map(q => q.id)).toEqual(['db', 'parts']);
      pickChoice(dialog, 1);
      pickChoice(dialog, 0);
      expect(dialog.selected.db).toEqual(['PostgreSQL']);
      setQuestionStep(dialog, 1);
      pickChoice(dialog, 0);
      pickChoice(dialog, 1);
      pickChoice(dialog, 0);
      dialog.text = 'and docs';
      expect(questionAnswers(dialog)).toEqual({ db: { selected: ['PostgreSQL'] }, parts: { selected: ['UI'], text: 'and docs' } });
      setQuestionStep(dialog, 0);
      expect(dialog.text).toBe('');
      expect(dialog.texts.parts).toBe('and docs');
      expect(shownAnswers(dialog)).toEqual({ db: 'PostgreSQL', parts: ['UI'] });
   });

   test('shows a multi question typed answer even without picks', () => {
      const dialog = questionDialog('q', '', parseQuestions(raw));
      setQuestionStep(dialog, 1);
      dialog.text = 'just the docs';
      expect(questionAnswers(dialog)).toEqual({ parts: { selected: [], text: 'just the docs' } });
      expect(shownAnswers(dialog)).toEqual({ parts: 'just the docs' });
   });

   test('takes the picks Tern reports, ignores unknown labels, and leaves unanswered questions out', () => {
      const dialog = questionDialog('q', '', parseQuestions(raw));
      setPicked(dialog, 'parts', ['API', 'Nope']);
      setPicked(dialog, 'db', ['SQLite', 'PostgreSQL']);
      expect(questionAnswers(dialog)).toEqual({ db: { selected: ['PostgreSQL'] }, parts: { selected: ['API'] } });
      expect(questionAnswers(questionDialog('q', '', parseQuestions(raw)))).toEqual({});
   });

   test('question_resolved closes a question answered elsewhere', () => {
      const t = emptyTranscript();
      applyUiRequest(t, ev({ type: 'extension_ui_request', id: 'q1', method: 'question', questions: raw }));
      applyEvent(t, ev({ type: 'question_resolved', id: 'q1', outcome: 'answered' }), 0);
      expect(t.dialogs).toEqual([]);
   });

   test('renders with Tern questions and an Other input per showing question', () => {
      const t = emptyTranscript();
      applyUiRequest(t, ev({ type: 'extension_ui_request', id: 'q1', method: 'question', questions: raw }));
      const { dock } = render(t);
      expect(dock).toContain('"variant":"list"');
      expect(dock).toContain('dock.composer.dialog.db.other');
      expect(dock).toContain('"detail":"Relational"');
   });
});

describe('select optionIds', () => {
   test('keeps the stable ids beside the labels', () => {
      const t = emptyTranscript();
      applyUiRequest(t, ev({ type: 'extension_ui_request', id: 's', method: 'select', title: 'Login', options: ['Browser', 'Code'], optionIds: ['browser', 'copy_code'] }));
      applyUiRequest(t, ev({ type: 'extension_ui_request', id: 's2', method: 'select', title: 'Old', options: ['A'] }));
      expect(t.dialogs[0]).toMatchObject({ options: ['Browser', 'Code'], optionIds: ['browser', 'copy_code'] });
      expect(t.dialogs[1]).not.toHaveProperty('optionIds');
   });
});

describe('omo 5.1.149 events', () => {
   test('extension_error shows omo notice, falling back to the raw error', () => {
      const t = emptyTranscript();
      applyEvent(t, ev({ type: 'extension_error', extensionPath: '/x/ext.ts', error: 'TypeError: raw', notice: { title: 'ext failed', detail: 'It could not load.', kind: 'error' } }), 0);
      applyEvent(t, ev({ type: 'extension_error', extensionPath: '/x/ext.ts', error: 'boom' }), 1);
      expect(notices(t)).toEqual(['ext failed\nIt could not load.', '/x/ext.ts: boom']);
   });

   test('usage limits, refused writes and recovered sessions become notices', () => {
      const t = emptyTranscript();
      applyEvent(t, ev({ type: 'retry_fallback_unavailable', model: 'openai/gpt', error: '429 limit' }), 0);
      applyEvent(t, ev({ type: 'transcript_write_failed', role: 'assistant', errorMessage: 'EACCES' }), 1);
      applyEvent(t, ev({ type: 'session_recovered', cause: 'disk_full', notice: 'The last message was not saved completely.' }), 2);
      expect(t.blocks).toMatchObject([
         { tone: 'error', text: 'openai/gpt hit a usage limit and has no fallback model: 429 limit' },
         { tone: 'error', text: 'The session file did not save an assistant message, so a reloaded session will not have it: EACCES' },
         { tone: 'warning', text: 'The last message was not saved completely.' },
      ]);
   });

   test('provider_wait shows in the working row until bytes resume', () => {
      const t = emptyTranscript();
      applyEvent(t, ev({ type: 'agent_start' }), 0);
      applyEvent(t, ev({ type: 'provider_wait', silentSince: 1000 }), 1);
      expect(render(t).dock).toContain('waiting for provider');
      applyEvent(t, ev({ type: 'provider_wait' }), 2);
      expect(t.providerWait).toBeUndefined();
      applyEvent(t, ev({ type: 'provider_wait', silentSince: 1000 }), 3);
      applyEvent(t, ev({ type: 'message_update', assistantMessageEvent: { type: 'text_delta', delta: 'x' } }), 4);
      expect(render(t).dock).not.toContain('waiting for provider');
   });

   test('assistant diagnostics show as muted notices', () => {
      const t = emptyTranscript();
      applyEvent(t, ev({ type: 'message_start', message: { role: 'assistant' } }), 0);
      applyEvent(t, ev({ type: 'message_end', message: { role: 'assistant', stopReason: 'stop', diagnostics: [{ type: 'claude_sdk_oauth_long_context_fallback', details: { message: 'Used the 200K window.' } }] } }), 1);
      expect(t.blocks.at(-1)).toMatchObject({ kind: 'notice', tone: 'info', text: 'Used the 200K window.' });
   });

   test('toolcall_start without partial shows a pending card; toolcall_end fills its args', () => {
      const t = emptyTranscript();
      applyEvent(t, ev({ type: 'message_start', message: { role: 'assistant' } }), 0);
      applyEvent(t, ev({ type: 'message_update', assistantMessageEvent: { type: 'toolcall_start', contentIndex: 0, id: 'c1', toolName: 'mcp__1a__Edit' }, resolvedToolName: 'edit' }), 1);
      expect(t.blocks.at(-1)).toMatchObject({ kind: 'tool', id: 'c1', name: 'edit', status: 'pending' });
      applyEvent(t, ev({ type: 'message_update', assistantMessageEvent: { type: 'toolcall_end', toolCall: { type: 'toolCall', id: 'c1', name: 'mcp__1a__Edit', arguments: { path: 'a.ts' } } }, resolvedToolName: 'edit' }), 2);
      expect(t.blocks.filter(b => b.kind === 'tool')).toMatchObject([{ id: 'c1', name: 'edit', args: { path: 'a.ts' } }]);
   });

   test('bash_execution_update goes to the command whose id it echoes', () => {
      const t = emptyTranscript();
      const first = shellBlock('sleep 1; echo a', false, 0);
      const second = shellBlock('echo b', false, 0);
      t.blocks.push(first, second);
      applyEvent(t, ev({ type: 'bash_execution_update', id: first.shellId, delta: 'a\n' }), 1);
      applyEvent(t, ev({ type: 'bash_execution_update', id: second.shellId, delta: 'b\n' }), 2);
      applyEvent(t, ev({ type: 'bash_execution_update', delta: 'c\n' }), 3);
      expect([first.output, second.output]).toEqual(['a\n', 'b\nc\n']);
   });
});

describe('Tern action names', () => {
   test('chrome-only events and widget commands keep their full command', () => {
      expect(showsSomething(ev({ type: 'model_changed' }))).toBe(false);
      expect(showsSomething(ev({ type: 'thinking_level_changed' }))).toBe(false);
      expect(showsSomething(ev({ type: 'service_tier_changed' }))).toBe(false);
      expect(widgetCommand('widget:/check x', '1')).toBe('/check x=1');
      expect(widgetCommand('widget:/check', undefined)).toBe('/check');
   });
});

describe('restored sessions', () => {
   test('show compaction and branch summaries and keep a failed reply error', () => {
      const t = emptyTranscript();
      loadMessages(t, {
         messages: [
            { role: 'compactionSummary', summary: 'We built X.\nThen Y.', tokensBefore: 150000, timestamp: 1 },
            { role: 'branchSummary', summary: 'Tried Z.', fromId: 'e1', timestamp: 2 },
            { role: 'assistant', content: [], stopReason: 'error', errorMessage: '529 overloaded', timestamp: 3 },
         ],
      });
      expect(t.blocks).toMatchObject([
         { kind: 'notice', text: 'Context compacted from 150K tokens.', detail: { head: 'Summary', lines: ['We built X.', 'Then Y.'] } },
         { kind: 'notice', text: 'Summary of the branch left behind.', detail: { lines: ['Tried Z.'] } },
         { kind: 'reply', error: '529 overloaded' },
      ]);
   });
});

describe('view props', () => {
   test('thoughts leave folding to Tern and images are bounded in cells', () => {
      const t = emptyTranscript();
      t.blocks.push(
         { kind: 'prompt', id: 'p', text: 'see', images: [{ data: 'iVBO', mimeType: 'image/png' }] },
         { kind: 'reply', id: 'r', parts: [{ type: 'thought', text: 'hm', live: false, at: 0, took: 1000 }], interrupted: false },
         { kind: 'tool', id: 't', name: 'read', args: { path: 'a.png' }, status: 'done', output: '', images: [{ data: 'iVBO', mimeType: 'image/png' }] }
      );
      const { main } = render(t);
      const thought = /"chatPart":"thought"[^}]*/.exec(main)?.[0] ?? '';
      expect(thought).toContain('"collapsible":true');
      expect(thought).not.toContain('"collapsed"');
      expect(main).toContain('"max":{"w":"30ch","h":"10lines"}');
      expect(main).toContain('"max":{"w":"60ch","h":"20lines"}');
      expect(main).not.toContain('px"');
   });

   test('settleKey waits for finished blocks and changes when a settled block does', () => {
      const reply: Block = { kind: 'reply', id: 'r', parts: [{ type: 'text', text: 'hi', live: true }], interrupted: false };
      expect(settleKey(reply)).toBeUndefined();
      reply.parts[0]!.live = false;
      const done = settleKey(reply);
      expect(done).toBeDefined();
      reply.usage = { elapsedMs: 1, input: 1, output: 1, cost: 0 };
      expect(settleKey(reply)).not.toBe(done);
      const run: AgentRun = { taskId: 'st_a', summary: 'alpha', status: 'running' };
      const tool: Block = { kind: 'tool', id: 't', name: 'task', args: {}, status: 'done', output: '', agents: [run] };
      expect(settleKey(tool)).toBeUndefined();
      run.status = 'done';
      expect(settleKey(tool)).toBeDefined();
   });

   test('the tray shows a card per subagent, most urgent first, and hides dismissed settled ones', () => {
      const t = emptyTranscript();
      const runs: AgentRun[] = [
         { taskId: 'st_done', summary: 'done one', status: 'done' },
         { taskId: 'st_run', summary: 'running one', status: 'running', turns: 3 },
         { taskId: 'st_fail', summary: 'failed one', status: 'failed', result: 'boom' },
      ];
      t.blocks.push({ kind: 'tool', id: 't', name: 'task', args: {}, status: 'done', output: '', at: 0, agents: runs });
      applyTaskLog(runs[1]!, `${JSON.stringify({ type: 'tool_execution', payload: { tool: 'grep' } })}\n`);
      expect(fleetItems(t, new Set()).map(item => item.ref)).toEqual(['st_fail', 'st_run', 'st_done']);
      expect(fleetItems(t, new Set(['st_done', 'st_run'])).map(item => item.ref)).toEqual(['st_fail', 'st_run']);
      const { dock, main } = render(t, { tray: trayState({ peek: 'st_run' }) });
      expect(dock).toContain('"role":"omp.tray"');
      expect(dock).toContain('"quiet":false');
      expect(dock).toContain('"peek":"st_run"');
      expect(dock).toContain('tray.kill=st_run');
      expect(dock).toContain('"role":"omp.hud.activity"');
      expect(main).toContain('"requests":3');
      expect(main).toContain('"name":"grep"');
      const empty = render(emptyTranscript(), { tray: trayState() }).dock;
      expect(empty).toContain('"hidden":true');
      expect(empty).not.toContain('omp.hud.activity');
   });
});
