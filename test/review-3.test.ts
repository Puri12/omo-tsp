import { describe, expect, test } from 'bun:test';
import { shouldFollowReplacement } from '../src/sessions.ts';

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
