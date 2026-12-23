import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chatArgs, findClaim, planLaunch, releaseClaim } from '../src/handoff.ts';

const BUNDLED = '/omo/plugin';

describe('chatArgs', () => {
   test('a bare omo opens a chat, with or without the extension its launcher adds', () => {
      expect(chatArgs([], BUNDLED)).toEqual({ args: [], savedSession: false });
      expect(chatArgs(['--extension', BUNDLED], BUNDLED)).toEqual({ args: [], savedSession: false });
   });

   test('model options pass through and saved-session options are taken out', () => {
      expect(chatArgs(['--model', 'a/b', '--thinking', 'high'], BUNDLED)).toEqual({ args: ['--model', 'a/b', '--thinking', 'high'], savedSession: false });
      for (const option of [['-c'], ['--continue'], ['-r'], ['--resume'], ['--session', 'x.jsonl']])
         expect(chatArgs([...option, '--provider', 'p'], BUNDLED)).toEqual({ args: ['--provider', 'p'], savedSession: true });
   });

   test('anything omo runs itself is left alone', () => {
      for (const argv of [['hello'], ['-p', 'hi'], ['--print'], ['--mode', 'rpc'], ['--mode=json'], ['update'], ['--attach', 's'], ['--extension', '/mine.ts'], ['--model'], ['-c', 'hello']])
         expect(chatArgs(argv, BUNDLED)).toBeUndefined();
   });
});

describe('planLaunch', () => {
   const agentDir = mkdtempSync(join(tmpdir(), 'omo-tsp-handoff-'));
   const folder = join(agentDir, 'sessions/--work--');
   const sessionFile = join(folder, '2026-12-23T00-00-00-000Z_mine.jsonl');
   const claimOf = (id: string): string => join(folder, 'session-holders', id, 'start.claim');
   const env = { TERN_PANE: '7', OMO_PACKAGE_DIR: '/omo', SENPI_CODING_AGENT_DIR: agentDir };
   const plan = (argv: string[], extra: Record<string, string | undefined> = {}, pid = 42) => planLaunch(argv, { ...env, ...extra }, '/omo/omo', pid, '/tsp/main.ts');

   beforeAll(() => {
      for (const [id, pid] of [['mine', 42], ['other', 43]] as const) {
         mkdirSync(join(folder, 'session-holders', id), { recursive: true });
         writeFileSync(claimOf(id), JSON.stringify({ pid }));
         writeFileSync(join(folder, `2026-12-23T00-00-00-000Z_${id}.jsonl`), '');
      }
      mkdirSync(join(folder, 'session-holders/broken'), { recursive: true });
      writeFileSync(claimOf('broken'), '{');
   });
   afterAll(() => rmSync(agentDir, { recursive: true }));

   test('runs omo-tsp on omo itself and points it back at omo', () => {
      const launch = plan(['--extension', BUNDLED, '--model', 'a/b']);
      expect(launch?.file).toBe('/omo/omo');
      expect(launch?.argv).toEqual(['/omo/omo', '/tsp/main.ts', '--model', 'a/b']);
      expect(launch?.env).toMatchObject({ OMO_TSP_COMMAND: '/omo/omo', OMO_TSP_ACTIVE: '1', BUN_BE_BUN: '1', TERN_PANE: '7' });
      expect(plan([], { OMO_INSTALLED_LAUNCHER: '/bin/omo' })?.env.OMO_TSP_COMMAND).toBe('/bin/omo');
      expect(plan([], { OMO_TSP_COMMAND: '/my/omo' })?.env.OMO_TSP_COMMAND).toBe('/my/omo');
   });

   test('stays out of the way outside Tern, when turned off, and under omo-tsp', () => {
      expect(plan([], { TERN_PANE: undefined })).toBeUndefined();
      expect(plan([], { OMO_TSP: '0' })).toBeUndefined();
      expect(plan([], { OMO_TSP_ACTIVE: '1' })).toBeUndefined();
   });

   test('a saved session opens by the file this process claimed, and only that claim is released', () => {
      const launch = plan(['-r', '--model', 'a/b']);
      expect(launch?.argv.slice(2)).toEqual(['--model', 'a/b', '--session', sessionFile]);
      expect(launch?.claim).toEqual({ path: claimOf('mine'), sessionFile });
      releaseClaim(launch!.claim!);
      expect(findClaim(join(agentDir, 'sessions'), 42)).toBeUndefined();
      expect(existsSync(claimOf('other'))).toBe(true);
   });

   test('a saved session without a claim of ours stays in omo', () => {
      expect(plan(['--continue'], {}, 99)).toBeUndefined();
      expect(plan(['--continue'], { SENPI_CODING_AGENT_DIR: join(agentDir, 'missing') })).toBeUndefined();
   });
});
