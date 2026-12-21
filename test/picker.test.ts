import { describe, expect, test } from 'bun:test';
import type { Key } from '@stencil-hq/tern';
import { Tree } from '@stencil-hq/tern';
import { choicePicker, commandPicker, commandToken, completeCommand, listPicker, modelPicker, pathPicker, pickerEvent, pickerKey, pickerNode, sessionPicker, shown, type ModelPicker } from '../src/picker.ts';

const lead = (query: string) => ({ kind: 'command' as const, query, start: 0, end: query.length + 1, inline: false });

const key = (name: string, extra: Partial<Key> = {}): Key =>
   ({ name, ctrl: false, alt: false, shift: false, meta: false, ...extra }) as Key;

const commands = {
   commands: [
      { name: 'todo', description: 'Show or edit the todo list', source: 'extension' },
      { name: 'goal', description: 'Set a goal', source: 'extension' },
      { name: 'git', description: 'Local git', source: 'skill' },
   ],
};

describe('file picker', () => {
   test('an @word mentions a project file, and a picked folder keeps the mention open', () => {
      expect(commandToken('read @src/pi', 12)).toEqual({ kind: 'file', query: 'src/pi', start: 5, end: 12, inline: true });
      expect(commandToken('mail me@host', 12)).toBeUndefined();
      const token = commandToken('read @pick and fix', 10);
      if (!token) throw new Error('expected a token');
      const picker = pathPicker(['src/', 'test/', 'test/picker.test.ts', 'src/main.ts', 'src/picker.ts'], token);
      expect(shown(picker).map(item => item.id)).toEqual(['src/picker.ts', 'test/picker.test.ts']);
      expect(completeCommand('read @pick and fix', token, 'src/picker.ts')).toEqual({ text: 'read @src/picker.ts and fix', cursor: 20 });
      expect(completeCommand('read @sr', { ...token, query: 'sr', end: 8 }, 'src/')).toEqual({ text: 'read @src/', cursor: 10 });
   });

   test('Tab completes only path-like words', () => {
      expect(commandToken('look at src/ma', 14, true)).toEqual({ kind: 'path', query: 'src/ma', start: 8, end: 14, inline: true });
      expect(commandToken('~/WO', 4, true)?.query).toBe('~/WO');
      expect(commandToken('look at main', 12, true)).toBeUndefined();
      expect(completeCommand('look at src/ma', { kind: 'path', query: 'src/ma', start: 8, end: 14, inline: true }, 'src/main.ts')).toEqual({ text: 'look at src/main.ts ', cursor: 20 });
   });
});

describe('command picker', () => {
   test('opens on the /word ending at the cursor, at the start of the draft or mid-sentence', () => {
      expect(commandToken('/go', 3)).toEqual({ kind: 'command', query: 'go', start: 0, end: 3, inline: false });
      expect(commandToken('/', 1)).toEqual({ kind: 'command', query: '', start: 0, end: 1, inline: false });
      expect(commandToken('/goal ship it', 13)).toBeUndefined();
      expect(commandToken('commit this /gi please', 15)).toEqual({ kind: 'command', query: 'gi', start: 12, end: 15, inline: true });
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
      expect(shown(picker).map(item => item.label)).toEqual(['/goal', '/skill:git', '/thinking', '/agents', '/session']);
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
      expect(pickerKey(bare, key('enter'))).toEqual({ type: 'run', text: '/eni', asTyped: true });
   });
});

describe('long lists', () => {
   test('send only the shown rows, counting the whole list in total', () => {
      const many = listPicker('session', Array.from({ length: 450 }, (_, at) => ({ id: `s${at}`, label: `Session ${at}` })));
      const props = new Tree('layer', pickerNode(many, 'composer')).props as { items: { id: string }[]; order: string[]; total: number };
      expect(props.items.length).toBeLessThanOrEqual(200);
      expect(props.items.map(item => item.id)).toEqual(props.order);
      expect(props.total).toBe(450);
   });
});

describe('shortcut list', () => {
   test('is only read: Enter or the Close action closes it', () => {
      const picker = listPicker('hotkeys', [{ id: '0', label: 'Ctrl+P', detail: 'next model' }]);
      expect(pickerKey(picker, key('enter'))).toEqual({ type: 'close' });
      expect(pickerEvent(picker, { ev: 'action', act: 'choose' })).toEqual({ type: 'close' });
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
      expect(shown(commandPicker(commands, lead('sess'))).map(item => item.label)).toEqual(['/sessions', '/session', '/resume', '/new', '/rename', '/fork', '/tree', '/clone', '/export']);
   });

   test('offers /exit and /quit, which complete into the composer to quit', () => {
      expect(shown(commandPicker(commands, lead('qu'))).map(item => item.label)[0]).toBe('/quit');
      expect(pickerKey(commandPicker(commands, lead('exi')), key('tab'))).toEqual({ type: 'command', name: 'exit' });
   });

   test('/resume is an alias of /sessions and ranks above a description mention', () => {
      const picker = commandPicker({ commands: [{ name: 'goal', description: 'Set or resume a goal', source: 'extension' }] }, lead('resume'));
      expect(shown(picker).map(item => item.id)).toEqual(['resume', 'goal']);
      expect(pickerKey(picker, key('enter'))).toEqual({ type: 'command', name: 'resume' });
   });

   test('Enter sends an unmatched command instead of only closing the picker', () => {
      const picker = commandPicker(commands, lead('res'));
      picker.query = 'zzz';
      picker.selected = undefined;
      expect(pickerKey(picker, key('enter'))).toBe('unhandled');
      expect(pickerKey(picker, key('tab'))).toEqual({ type: 'close' });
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
      // A level picked on another model waits to go with it.
      expect(pickerKey(picker, key('right', { alt: true }))).toEqual({ type: 'none' });
      expect(pickerKey(picker, key('enter'))).toEqual({
         type: 'model',
         model: { provider: 'rm', id: 'cc/claude-haiku-5-5', name: 'Claude Haiku 5.5' },
         level: 'high',
      });
   });

   describe('per-model thinking levels', () => {
      const leveled = {
         models: [
            { id: 'opus', provider: 'rm', name: 'Opus', supportedThinkingLevels: ['off', 'low', 'medium', 'high', 'xhigh', 'max'] },
            { id: 'mini', provider: 'rm', name: 'Mini', supportedThinkingLevels: ['off', 'low', 'medium'] },
            { id: 'plain', provider: 'rm', name: 'Plain', supportedThinkingLevels: ['off'] },
            { id: 'old', provider: 'rm', name: 'Old' },
         ],
      };
      const levelSteps = (picker: ModelPicker): unknown => {
         const props = new Tree('layer', pickerNode(picker, 'composer')).props as { level?: { steps: { id: string }[]; value: string } };
         return props.level && { steps: props.level.steps.map(step => step.id), value: props.level.value };
      };

      test('the slider follows the highlighted model and clamps an unsupported level', () => {
         const picker = modelPicker(leveled, { provider: 'rm', id: 'opus' }, ['off', 'low', 'high'], 'xhigh');
         expect(levelSteps(picker)).toEqual({ steps: ['off', 'low', 'medium', 'high', 'xhigh', 'max'], value: 'xhigh' });
         pickerKey(picker, key('down'));
         expect(levelSteps(picker)).toEqual({ steps: ['off', 'low', 'medium'], value: 'medium' });
         pickerEvent(picker, { ev: 'select', item: 'rm/plain' });
         expect(levelSteps(picker)).toEqual({ steps: ['off'], value: 'off' });
         // A model row without supportedThinkingLevels uses the current model's levels.
         pickerEvent(picker, { ev: 'select', item: 'rm/old' });
         expect(picker.levels).toEqual(['off', 'low', 'high']);
         // Back on the current model, its own level shows again.
         pickerEvent(picker, { ev: 'select', item: 'rm/opus' });
         expect(picker.thinking).toBe('xhigh');
      });

      test('applies only a picked level the chosen model supports', () => {
         const picker = modelPicker(leveled, { provider: 'rm', id: 'opus' }, [], 'high');
         expect(pickerKey(picker, key('right', { alt: true }))).toEqual({ type: 'thinking', level: 'xhigh' });
         pickerEvent(picker, { ev: 'select', item: 'rm/mini' });
         expect(picker.thinking).toBe('medium');
         expect(pickerEvent(picker, { ev: 'action', act: 'level', value: 'max' })).toEqual({ type: 'none' });
         expect(pickerEvent(picker, { ev: 'action', act: 'choose' })).toEqual({ type: 'model', model: { provider: 'rm', id: 'mini', name: 'Mini' }, level: 'medium' });
         const untouched = modelPicker(leveled, { provider: 'rm', id: 'opus' }, [], 'high');
         pickerEvent(untouched, { ev: 'select', item: 'rm/mini' });
         expect(pickerEvent(untouched, { ev: 'action', act: 'choose' })).toEqual({ type: 'model', model: { provider: 'rm', id: 'mini', name: 'Mini' } });
      });
   });
});
