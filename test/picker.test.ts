import { describe, expect, test } from 'bun:test';
import type { Key } from '@stencil-hq/tern';
import { choicePicker, commandPicker, commandQuery, modelPicker, pickerEvent, pickerKey, sessionPicker, shown } from '../src/picker.ts';

const key = (name: string, extra: Partial<Key> = {}): Key =>
   ({ name, ctrl: false, alt: false, shift: false, meta: false, ...extra }) as Key;

const commands = {
   commands: [
      { name: 'todo', description: 'Show or edit the todo list', source: 'extension' },
      { name: 'goal', description: 'Set a goal', source: 'extension' },
      { name: 'git', description: 'Local git', source: 'skill' },
   ],
};

describe('command picker', () => {
   test('opens only while the draft is a single slash word', () => {
      expect(commandQuery('/go')).toBe('go');
      expect(commandQuery('/')).toBe('');
      expect(commandQuery('/goal ship it')).toBeUndefined();
      expect(commandQuery('hello /go')).toBeUndefined();
   });

   test('filters by the typed word, names skills as skill commands, and completes the selection', () => {
      const picker = commandPicker(commands, 'g');
      expect(shown(picker).map(item => item.label)).toEqual(['/goal', '/skill:git']);
      expect(pickerKey(picker, key('down'))).toEqual({ type: 'none' });
      expect(pickerKey(picker, key('tab'))).toEqual({ type: 'command', name: 'skill:git' });
      expect(pickerKey(picker, key('a', { text: 'a' }))).toBe('unhandled');
   });
});

describe('choice picker', () => {
   test('a bare command whose choices need a terminal picker runs the picked argument', () => {
      expect(choicePicker('/eni auto')).toBeUndefined();
      expect(choicePicker('/todo')).toBeUndefined();
      const picker = choicePicker('/eni');
      if (!picker) throw new Error('expected a choice picker');
      for (const ch of 'au') pickerKey(picker, key(ch, { text: ch }));
      expect(shown(picker).map(item => item.id)).toEqual(['auto']);
      expect(pickerKey(picker, key('enter'))).toEqual({ type: 'run', text: '/eni auto' });
   });
});

describe('session picker', () => {
   const sessions = [
      { path: '/s/b.jsonl', id: 'b', at: 2, name: 'Fix the build' },
      { path: '/s/a.jsonl', id: 'a', at: 1, firstPrompt: 'write the docs\nand push' },
      { path: '/s/empty.jsonl', id: 'empty', at: 0 },
   ];

   test('opens on the current session, labels rows by name or first prompt, and opens the picked one', () => {
      const picker = sessionPicker(sessions, '/s/b.jsonl');
      expect(picker.selected).toBe('/s/b.jsonl');
      expect(picker.items.map(item => item.label)).toEqual(['Fix the build', 'write the docs']);
      expect(sessionPicker(sessions, '/s/empty.jsonl').items.find(item => item.id === '/s/empty.jsonl')?.label).toBe('New session');
      for (const ch of 'docs') pickerKey(picker, key(ch, { text: ch }));
      expect(shown(picker).map(item => item.id)).toEqual(['/s/a.jsonl']);
      expect(pickerKey(picker, key('enter'))).toEqual({ type: 'session', path: '/s/a.jsonl' });
      expect(pickerEvent(picker, { ev: 'activate', item: '/s/b.jsonl' })).toEqual({ type: 'session', path: '/s/b.jsonl' });
   });

   test('the command picker offers the sessions commands omo-tsp runs itself', () => {
      expect(shown(commandPicker(commands, 'session')).map(item => item.label)).toEqual(['/sessions', '/new']);
   });
});

describe('model picker', () => {
   const models = {
      models: [
         { id: 'cc/claude-opus-5-5', provider: 'rm', name: 'Claude Opus 5.5' },
         { id: 'cc/claude-haiku-5-5', provider: 'rm', name: 'Claude Haiku 5.5' },
      ],
   };

   test('a row click selects and the Use model button applies the selection', () => {
      const picker = modelPicker(models, { provider: 'rm', id: 'cc/claude-opus-5-5' }, [], undefined);
      expect(pickerEvent(picker, { ev: 'select', item: 'rm/cc/claude-haiku-5-5' })).toEqual({ type: 'none' });
      expect(pickerEvent(picker, { ev: 'action', act: 'choose' })).toEqual({
         type: 'model',
         model: { provider: 'rm', id: 'cc/claude-haiku-5-5', name: 'Claude Haiku 5.5' },
      });
   });

   test('searches by typing, picks with Enter and steps thinking with Alt+arrows', () => {
      const picker = modelPicker(models, { provider: 'rm', id: 'cc/claude-opus-5-5' }, ['low', 'medium', 'high'], 'medium');
      expect(picker.selected).toBe('rm/cc/claude-opus-5-5');
      for (const ch of 'haiku') pickerKey(picker, key(ch, { text: ch }));
      expect(shown(picker).map(item => item.id)).toEqual(['rm/cc/claude-haiku-5-5']);
      expect(pickerKey(picker, key('right', { alt: true }))).toEqual({ type: 'thinking', level: 'high' });
      expect(pickerKey(picker, key('enter'))).toEqual({
         type: 'model',
         model: { provider: 'rm', id: 'cc/claude-haiku-5-5', name: 'Claude Haiku 5.5' },
      });
   });
});
