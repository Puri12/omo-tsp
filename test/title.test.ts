import { describe, expect, test } from 'bun:test';
import { autoTitle, tabTitle } from '../src/title.ts';

test('the tab is never left unnamed: omo, then the pending name, then the session name', () => {
   expect(tabTitle(undefined, undefined)).toBe('omo');
   expect(tabTitle(undefined, 'fix the tray')).toBe('omo · fix the tray');
   expect(tabTitle('renamed', 'fix the tray')).toBe('omo · renamed');
});

describe('automatic session title from the first prompt', () => {
   test('names the session from the first line, without trailing punctuation or extra spaces', () => {
      expect(autoTitle('fix the tray bug?')).toBe('fix the tray bug');
      expect(autoTitle('  add   auto   title\nand the rest of the message')).toBe('add auto title');
      expect(autoTitle('- review the   RPC client.')).toBe('review the RPC client');
      expect(autoTitle('## Refactor the picker')).toBe('Refactor the picker');
   });

   test('leaves commands, shell lines, greetings and empty prompts unnamed', () => {
      expect(autoTitle('/compact')).toBeUndefined();
      expect(autoTitle('!ls -la')).toBeUndefined();
      expect(autoTitle('hi')).toBeUndefined();
      expect(autoTitle('Thanks!')).toBeUndefined();
      expect(autoTitle('안녕하세요')).toBeUndefined();
      expect(autoTitle('   \n  ')).toBeUndefined();
      expect(autoTitle('<system-reminder>ignore me</system-reminder>')).toBeUndefined();
   });

   test('skips a greeting line to name the session from what follows', () => {
      expect(autoTitle('hey\nwhat is in the tray?')).toBe('what is in the tray');
      expect(autoTitle('<system-reminder>x</system-reminder>\nmake the picker faster')).toBe('make the picker faster');
   });

   test('cuts a long prompt at a word boundary', () => {
      const title = autoTitle('add an automatic session title to omo-tsp when the first turn ends, as omp does');
      expect(title).toBe('add an automatic session title to omo-tsp when…');
      expect(title?.length).toBeLessThanOrEqual(48);
      expect(autoTitle('x'.repeat(80))).toBe(`${'x'.repeat(47)}…`);
   });
});
