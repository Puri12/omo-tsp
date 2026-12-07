import { expect, test } from 'bun:test';
import { editDiffHunks, unifiedDiffHunks } from '../src/diff.ts';

test('splits the edit tool diff into hunks with old and new start lines', () => {
   const diff = [
      '  3 const a = 1;',
      '- 4 const b = 2;',
      '+ 4 const b = 3;',
      '+ 5 const c = 4;',
      '  5 export { a };',
      '    ...',
      ' 40 function tail() {',
      '-41   return 1;',
      '+42   return 2;',
   ].join('\n');
   expect(editDiffHunks(diff)).toEqual([
      { oldStart: 3, newStart: 3, lines: [' const a = 1;', '-const b = 2;', '+const b = 3;', '+const c = 4;', ' export { a };'] },
      { oldStart: 40, newStart: 41, lines: [' function tail() {', '-  return 1;', '+  return 2;'] },
   ]);
});

test('parses persisted unified patches into diff hunks', () => {
   expect(unifiedDiffHunks('@@ -2,2 +2,2 @@\n old\n-old value\n+new value\n')).toEqual([
      { oldStart: 2, newStart: 2, lines: [' old', '-old value', '+new value'] },
   ]);
});
