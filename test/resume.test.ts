import { describe, expect, test } from 'bun:test';
import { resumeArgs, resumeSequence } from '../src/resume.ts';

const TOKEN = 'dummy-token-replace-me';

describe('OSC 7577 resume report', () => {
   test('matches the specification examples byte for byte', () => {
      expect(resumeSequence(TOKEN, 74877, 1795543200, { argv: ['lazygit'], cwd: '/home/user/src/project' })).toBe(
         '\x1b]7577;pid=74877:time=1795543200:argv=bGF6eWdpdA==:cwd=L2hvbWUvdXNlci9zcmMvcHJvamVjdA==:mac=35cb909805c380336efd3689a125acc774a9dec8422a1d21492ebec06ca758e1\x1b\\'
      );
      expect(resumeSequence(TOKEN, 74877, 1795543200, 'clear')).toBe(
         '\x1b]7577;pid=74877:time=1795543200:clear=1:mac=c30603369f98fef581a4098be889175b0c74f0641e49f8b25f4326cb38f97c93\x1b\\'
      );
   });

   test('resumes the current session in place of the one omo was told to pick', () => {
      expect(resumeArgs([], '/s/b.jsonl')).toEqual(['--session', '/s/b.jsonl']);
      expect(resumeArgs(['--model', 'x', '--session', '/s/a.jsonl', '-c'], '/s/b.jsonl')).toEqual(['--model', 'x', '--session', '/s/b.jsonl']);
      expect(resumeArgs(['--session=/s/a.jsonl', '--continue'], '/s/b.jsonl')).toEqual(['--session', '/s/b.jsonl']);
   });
});
