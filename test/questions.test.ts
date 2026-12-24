import { describe, expect, test } from 'bun:test';
import type { Key } from '@stencil-hq/tern';
import { digitsToText, openComment, parseQuestions, pickDigit, questionAnswers, questionDialog, setPicked, setQuestionStep } from '../src/questions.ts';

const key = (text: string, extra: Partial<Key> = {}): Key => ({ name: text, text, ctrl: false, alt: false, shift: false, meta: false, ...extra });
const dialogOf = (multiSelect = false) =>
   questionDialog('q', '', parseQuestions([
      { id: 'how', question: 'How?', options: [{ label: 'Fix' }, { label: 'Plan' }, { label: 'Stop' }], multiSelect },
      { id: 'why', question: 'Why?', options: [{ label: 'Bug' }, { label: 'Feature' }] },
   ]));

describe('digits in a question', () => {
   test('a digit alone picks its choice', () => {
      const dialog = dialogOf();
      expect(pickDigit(dialog, key('2'))).toBe(true);
      expect(questionAnswers(dialog)).toEqual({ how: { selected: ['Plan'] } });
   });

   test('text after a digit takes it back as the start of the typed answer', () => {
      const dialog = dialogOf();
      setPicked(dialog, 'how', 'Stop');
      pickDigit(dialog, key('2'));
      expect(pickDigit(dialog, key('번'))).toBe(false);
      expect(digitsToText(dialog)).toBe(1);
      expect(dialog).toMatchObject({ text: '2', cursor: 1, selected: { how: ['Stop'] } });
      expect(digitsToText(dialog)).toBe(0);
   });

   test('several digits come back in order, their multi picks undone', () => {
      const dialog = dialogOf(true);
      pickDigit(dialog, key('1'));
      pickDigit(dialog, key('2'));
      expect(dialog.selected.how).toEqual(['Fix', 'Plan']);
      expect(pickDigit(dialog, key('0'))).toBe(false);
      digitsToText(dialog);
      expect(dialog).toMatchObject({ text: '12', selected: { how: [] } });
   });

   test('a digit with no such choice, inside text, with a modifier or pasted is not a pick', () => {
      const dialog = dialogOf();
      expect(pickDigit(dialog, key('4'))).toBe(false);
      expect(pickDigit(dialog, key('2', { alt: true }))).toBe(false);
      expect(pickDigit(dialog, key('2', { name: 'paste' }))).toBe(false);
      dialog.text = 'about ';
      expect(pickDigit(dialog, key('2'))).toBe(false);
      expect(dialog.selected).toEqual({});
   });

   test('a click, another question or the comment step keeps the pick', () => {
      const leave = [(d: ReturnType<typeof dialogOf>) => setPicked(d, 'how', 'Plan'), (d: ReturnType<typeof dialogOf>) => setQuestionStep(d, 1), openComment];
      for (const step of leave) {
         const dialog = dialogOf();
         pickDigit(dialog, key('2'));
         step(dialog);
         expect(digitsToText(dialog)).toBe(0);
         expect(dialog.selected.how).toEqual(['Plan']);
      }
   });
});
