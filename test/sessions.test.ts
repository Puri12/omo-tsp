import { expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { listSessions, summarizeSession } from '../src/sessions.ts';

const line = (entry: object): string => JSON.stringify(entry);

test('summarizes a session from its header, latest name and first prompt, ignoring a cut-off last line', () => {
   const head = [
      line({ type: 'session', version: 3, id: 's1', timestamp: '2026-12-07T09:00:00.000Z', cwd: '/w' }),
      line({ type: 'session_info', name: 'first title' }),
      line({ type: 'message', message: { role: 'user', content: [{ type: 'text', text: 'fix the build\nthen test' }] } }),
      line({ type: 'message', message: { role: 'user', content: [{ type: 'text', text: 'second prompt' }] } }),
      line({ type: 'session_info', name: 'renamed' }),
      '{"type":"message","message":{"role":"assis',
   ].join('\n');
   expect(summarizeSession('/d/s1.jsonl', head)).toEqual({
      path: '/d/s1.jsonl',
      id: 's1',
      at: Date.parse('2026-12-07T09:00:00.000Z'),
      name: 'renamed',
      firstPrompt: 'fix the build\nthen test',
   });
   expect(summarizeSession('/d/x.jsonl', line({ type: 'message', message: { role: 'user', content: 'no header' } }))).toBeUndefined();
});

test('lists the saved sessions of a folder newest first and skips other files', async () => {
   const dir = await mkdtemp(join(tmpdir(), 'omo-tsp-sessions-'));
   try {
      await Bun.write(join(dir, 'old.jsonl'), line({ type: 'session', id: 'old', timestamp: '2026-12-01T00:00:00.000Z' }));
      await Bun.write(join(dir, 'new.jsonl'), line({ type: 'session', id: 'new', timestamp: '2026-12-07T00:00:00.000Z' }));
      await Bun.write(join(dir, 'notes.txt'), 'not a session');
      expect((await listSessions(dir)).map(session => session.id)).toEqual(['new', 'old']);
   } finally {
      await rm(dir, { recursive: true, force: true });
   }
});
