import { describe, expect, test } from 'bun:test';
import type { Key } from '@stencil-hq/tern';
import { choicePicker, commandPicker, commandToken, completeCommand, modelPicker, pickerEvent, pickerKey, sessionPicker, shown } from '../src/picker.ts';

const lead = (query: string) => ({ query, start: 0, end: query.length + 1, inline: false });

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
   test('opens on the /word ending at the cursor, at the start of the draft or mid-sentence', () => {
      expect(commandToken('/go', 3)).toEqual({ query: 'go', start: 0, end: 3, inline: false });
      expect(commandToken('/', 1)).toEqual({ query: '', start: 0, end: 1, inline: false });
      expect(commandToken('/goal ship it', 13)).toBeUndefined();
      expect(commandToken('commit this /gi please', 15)).toEqual({ query: 'gi', start: 12, end: 15, inline: true });
      expect(commandToken('commit this /git', 13)).toBeUndefined();
      expect(commandToken('a/b', 3)).toBeUndefined();
   });

   test('mid-sentence it offers only skills and inserts them as $skill:name, keeping the rest of the draft', () => {
      const token = commandToken('commit this /g please', 14);
      if (!token) throw new Error('expected a token');
      const picker = commandPicker(commands, token);
      expect(shown(picker).map(item => item.label)).toEqual(['$skill:git']);
      expect(completeCommand('commit this /g please', token, 'skill:git')).toEqual({ text: 'commit this $skill:git please', cursor: 23 });
      expect(completeCommand('/go and more', lead('go'), 'goal')).toEqual({ text: '/goal and more', cursor: 6 });
   });

   test('a name starting with the typed word ranks first, a mere mention in the description last', () => {
      const picker = commandPicker(
         {
            commands: [
               { name: 'omarchy', description: 'plugins and keybindings', source: 'skill' },
               { name: 'reverse-engineer-anything', description: 'binaries', source: 'skill' },
               { name: 'pi-git-tools', description: 'tools', source: 'skill' },
               ...commands.commands,
            ],
         },
         lead('gi')
      );
      expect(shown(picker).map(item => item.label)).toEqual(['/skill:git', '/skill:pi-git-tools', '/skill:reverse-engineer-anything', '/skill:omarchy']);
   });

   test('filters by the typed word, names skills as skill commands, and completes the selection', () => {
      const picker = commandPicker(commands, lead('g'));
      expect(shown(picker).map(item => item.label)).toEqual(['/goal', '/skill:git', '/thinking', '/session']);
      expect(pickerKey(picker, key('down'))).toEqual({ type: 'none' });
      expect(pickerKey(picker, key('tab'))).toEqual({ type: 'command', name: 'skill:git' });
      expect(pickerKey(picker, key('a', { text: 'a' }))).toBe('unhandled');
   });
});

describe('choice picker', () => {
   test('runs the picked argument, or the bare command from its own row', () => {
      const picker = choicePicker('eni', 'pi-eni: on, off, or auto', [
         { id: 'on', label: 'on' },
         { id: 'auto', label: 'auto' },
      ]);
      expect(picker.items.map(item => item.label)).toEqual(['on', 'auto', '/eni']);
      for (const ch of 'au') pickerKey(picker, key(ch, { text: ch }));
      expect(shown(picker).map(item => item.id)).toEqual(['auto']);
      expect(pickerKey(picker, key('enter'))).toEqual({ type: 'run', text: '/eni auto' });
      const bare = choicePicker('eni', 'ENI', [{ id: 'on', label: 'on' }]);
      pickerKey(bare, key('down'));
      expect(pickerKey(bare, key('enter'))).toEqual({ type: 'run', text: '/eni' });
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

   test('the command picker offers the omo TUI commands omo-tsp runs itself', () => {
      expect(shown(commandPicker(commands, lead('sess'))).map(item => item.label)).toEqual(['/sessions', '/session', '/new', '/rename', '/fork', '/tree', '/clone', '/export']);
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
