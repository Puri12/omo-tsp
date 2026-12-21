import { describe, expect, test } from 'bun:test';
import { Tree, type Node } from '@stencil-hq/tern';
import { openComment, parseQuestions, pickChoice, questionDialog, questionResponse, setQuestionStep } from '../src/questions.ts';
import { appendFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { followTaskLog, forgetTaskLog, shouldFollowReplacement, taskLogCursor } from '../src/sessions.ts';
import { localTime } from '../src/format.ts';
import { sessionPicker } from '../src/picker.ts';
import { applyEvent, applyTaskLog, applyTaskLogCount, applyUiRequest, emptyTranscript, type AgentRun, type Transcript } from '../src/transcript.ts';
import type { RpcEvent } from '../src/rpc.ts';
import { DIALOG_EDITOR_ID, view, type ViewState } from '../src/view.ts';

const ev = (event: object): RpcEvent => event as RpcEvent;
const render = (transcript: Transcript, extra: Partial<ViewState> = {}) => {
   const v = view({ transcript, draft: { text: '', cursor: 0, images: [] }, ready: true, now: 10_000, cwd: '/work', blobOf: () => 'blob', ...extra });
   const json = (region: string, node: Node | null): string => (node ? JSON.stringify(new Tree(region, node)) : '');
   return { main: json('main', v.main), dock: json('dock', v.dock) };
};
describe('session_replaced (#13)', () => {
   test('reads the session an extension swapped in', () => {
      expect(shouldFollowReplacement({ replacing: false, current: '/s/a.jsonl', event: { sessionFile: '/s/b.jsonl' } })).toBe(true);
      expect(shouldFollowReplacement({ replacing: false, current: undefined, event: { sessionFile: '/s/b.jsonl' } })).toBe(true);
   });

   test('a swap to an unsaved session is followed', () => {
      expect(shouldFollowReplacement({ replacing: false, current: '/s/a.jsonl', event: {} })).toBe(true);
   });

   test('ignores its own replace request, which reads the session after the reply', () => {
      expect(shouldFollowReplacement({ replacing: true, current: '/s/a.jsonl', event: { sessionFile: '/s/b.jsonl' } })).toBe(false);
   });

   test('ignores a late broadcast for the session already showing', () => {
      expect(shouldFollowReplacement({ replacing: false, current: '/s/b.jsonl', event: { sessionFile: '/s/b.jsonl' } })).toBe(false);
   });
});

describe('question comment (#14)', () => {
   const raw = [
      { id: 'db', header: 'Database', question: 'Which database?', options: [{ label: 'PostgreSQL' }, { label: 'SQLite' }] },
      { id: 'parts', header: 'Parts', question: 'Which parts?', options: [{ label: 'API' }, { label: 'UI' }], multiSelect: true },
   ];
   const answered = () => {
      const dialog = questionDialog('q1', 'Setup', parseQuestions(raw));
      pickChoice(dialog, 1);
      setQuestionStep(dialog, 1);
      pickChoice(dialog, 0);
      openComment(dialog);
      return dialog;
   };

   test('sends the answers alone when no comment was written', () => {
      expect(questionResponse(answered())).toEqual({ id: 'q1', answers: { db: { selected: ['SQLite'] }, parts: { selected: ['API'] } } });
   });

   test('sends a written comment, trimmed, with the answers', () => {
      const dialog = answered();
      dialog.comment = { text: '  keep it small \n', cursor: 0 };
      expect(questionResponse(dialog)).toEqual({ id: 'q1', answers: { db: { selected: ['SQLite'] }, parts: { selected: ['API'] } }, comment: 'keep it small' });
   });

   test('leaves out a comment of only whitespace, which omo would not count', () => {
      const dialog = answered();
      dialog.comment = { text: ' \n\t', cursor: 0 };
      expect(questionResponse(dialog)).not.toHaveProperty('comment');
   });

   test('the comment step draws the answers and an editor instead of the questions node', () => {
      const t = emptyTranscript();
      applyUiRequest(t, ev({ type: 'extension_ui_request', id: 'q1', method: 'question', questions: raw }));
      const dialog = t.dialogs[0];
      if (dialog?.method !== 'question') throw new Error('no question dialog');
      expect(render(t).dock).toContain('"k":"questions"');
      pickChoice(dialog, 0);
      openComment(dialog);
      dialog.comment = { text: 'note', cursor: 4 };
      const { dock } = render(t);
      expect(dock).not.toContain('"k":"questions"');
      expect(dock).toContain(`"${DIALOG_EDITOR_ID}"`);
      expect(dock).toContain('"text":"note"');
      expect(dock).toContain('PostgreSQL');
      expect(dock).toContain('Enter to send · Esc to skip the comment');
   });
});

describe('incremental task log (#15)', () => {
   const call = (tool: string): string => `${JSON.stringify({ type: 'tool_execution', payload: { tool } })}\n`;
   const run = (): AgentRun => ({ taskId: 'st_1', status: 'running' }) as AgentRun;
   const setup = async () => {
      const agentDir = await mkdtemp(join(tmpdir(), 'omo-tsp-log-'));
      const logs = join(agentDir, 'projects', 'p', 'senpi-task', 'logs');
      await mkdir(logs, { recursive: true });
      const taskId = `st_${Math.random().toString(36).slice(2)}`;
      return { agentDir, taskId, log: join(logs, `${taskId}.jsonl`), sessionFile: join(agentDir, 'sessions', 'p', 's.jsonl') };
   };

   test('reads only what was appended, joining a line cut mid-write, and starts over when the log shrinks', async () => {
      const { agentDir, taskId, log, sessionFile } = await setup();
      try {
         const cursor = taskLogCursor();
         expect(await followTaskLog(sessionFile, taskId, cursor)).toBe(false);
         await writeFile(log, call('read') + call('grep'));
         expect(await followTaskLog(sessionFile, taskId, cursor)).toBe(true);
         expect(cursor).toMatchObject({ tools: 2, lastTool: 'grep' });
         // Nothing new: the same lines are not counted twice.
         await followTaskLog(sessionFile, taskId, cursor);
         expect(cursor.tools).toBe(2);
         const next = call('bash');
         await appendFile(log, next.slice(0, 10));
         await followTaskLog(sessionFile, taskId, cursor);
         expect(cursor).toMatchObject({ tools: 2, lastTool: 'grep' });
         await appendFile(log, next.slice(10));
         await followTaskLog(sessionFile, taskId, cursor);
         expect(cursor).toMatchObject({ tools: 3, lastTool: 'bash' });
         await writeFile(log, call('edit'));
         await followTaskLog(sessionFile, taskId, cursor);
         expect(cursor).toMatchObject({ tools: 1, lastTool: 'edit' });
         forgetTaskLog(taskId);
      } finally {
         await rm(agentDir, { recursive: true, force: true });
      }
   });

   test('a log read in pieces shows the same as the whole log', async () => {
      const { agentDir, taskId, log, sessionFile } = await setup();
      try {
         const whole = call('read') + 'not json\n' + call('grep') + call('bash');
         const full = run();
         applyTaskLog(full, whole);
         const cursor = taskLogCursor();
         const pieces = run();
         await writeFile(log, whole.slice(0, 30));
         await followTaskLog(sessionFile, taskId, cursor);
         applyTaskLogCount(pieces, cursor);
         await appendFile(log, whole.slice(30));
         await followTaskLog(sessionFile, taskId, cursor);
         expect(applyTaskLogCount(pieces, cursor)).toBe(true);
         expect(applyTaskLogCount(pieces, cursor)).toBe(false);
         expect(pieces).toEqual(full);
         expect(full).toMatchObject({ tools: 3, lastTool: 'bash', activity: 'bash · 3 tool calls' });
         forgetTaskLog(taskId);
      } finally {
         await rm(agentDir, { recursive: true, force: true });
      }
   });

   test('a finished subagent keeps its row as it was', () => {
      const done = { ...run(), status: 'done' } as AgentRun;
      expect(applyTaskLogCount(done, { tools: 4, lastTool: 'bash' })).toBe(false);
      expect(done.activity).toBeUndefined();
   });
});

describe('Tern hour12 (#16)', () => {
   const at = (h: number, m: number): number => new Date(2026, 11, 21, h, m).getTime();

   test('a 24-hour clock keeps the old format', () => {
      expect(localTime(at(15, 5))).toBe('2026-12-21 15:05');
      expect(localTime(at(0, 7), false)).toBe('2026-12-21 00:07');
   });

   test('a 12-hour clock shows AM/PM, midnight and noon as 12', () => {
      expect(localTime(at(15, 5), true)).toBe('2026-12-21 3:05 PM');
      expect(localTime(at(0, 0), true)).toBe('2026-12-21 12:00 AM');
      expect(localTime(at(12, 0), true)).toBe('2026-12-21 12:00 PM');
      expect(localTime(at(9, 30), true)).toBe('2026-12-21 9:30 AM');
   });

   test('the session picker and the usage-limit reset follow the clock', () => {
      const picker = sessionPicker([{ path: '/s/a.jsonl', id: 'a', at: at(15, 5), firstPrompt: 'hi' }], '/s/a.jsonl', true);
      expect(JSON.stringify(picker)).toContain('2026-12-21 3:05 PM');
      const t = { ...emptyTranscript(), hour12: true };
      applyEvent(t, ev({ type: 'retry_fallback_unavailable', model: 'a/m', error: 'limit', resetAt: at(0, 0) }), 0);
      expect(t.blocks.flatMap(b => (b.kind === 'notice' ? [b.text] : []))).toEqual(['a/m hit a usage limit and has no fallback model: limit Resets 2026-12-21 12:00 AM.']);
   });
});

describe('Tern reduceMotion (#17)', () => {
   const thinking = (): Transcript => {
      const t = emptyTranscript();
      applyEvent(t, ev({ type: 'agent_start' }), 0);
      applyEvent(t, ev({ type: 'message_start', message: { role: 'assistant', content: [] } }), 0);
      applyEvent(t, ev({ type: 'message_update', assistantMessageEvent: { type: 'thinking_start' } }), 0);
      t.working = true;
      return t;
   };

   test('spinners and shimmer show by default', () => {
      const { main, dock } = render(thinking());
      expect(main).toContain('"k":"spinner"');
      expect(dock).toContain('"k":"spinner"');
      expect(dock).toContain('"k":"shimmer"');
   });

   test('Reduce Motion drops them and keeps the Working label as text', () => {
      const { main, dock } = render(thinking(), { reduceMotion: true });
      expect(main).not.toContain('"k":"spinner"');
      expect(main).toContain('Thinking…');
      expect(dock).not.toContain('"k":"spinner"');
      expect(dock).not.toContain('"k":"shimmer"');
      expect(dock).toMatch(/"k":"text","p":\{"key":"label","role":"omp\.working\.label"/);
   });
});
