import { expect, test } from 'bun:test';
import { forkItems, parseLocal, sessionSummary, treeItems, trustItems } from '../src/commands.ts';
import { TUI_ONLY_COMMANDS } from '../src/picker.ts';

test('reads omo TUI commands off a sent draft, aliases included, and leaves everything else to omo', () => {
   expect(parseLocal('/compact focus on the parser', TUI_ONLY_COMMANDS)).toEqual({ name: 'compact', arg: 'focus on the parser' });
   expect(parseLocal('/name release prep', TUI_ONLY_COMMANDS)).toEqual({ name: 'rename', arg: 'release prep' });
   expect(parseLocal('/tree', TUI_ONLY_COMMANDS)).toEqual({ name: 'tree' });
   expect(parseLocal('/help', TUI_ONLY_COMMANDS)).toEqual({ name: 'hotkeys' });
   expect(parseLocal('/settings', TUI_ONLY_COMMANDS)).toEqual({ name: 'tui-only', command: 'settings' });
   expect(parseLocal('/tree now', TUI_ONLY_COMMANDS)).toBeUndefined();
   expect(parseLocal('/todo', TUI_ONLY_COMMANDS)).toBeUndefined();
   expect(parseLocal('compact this', TUI_ONLY_COMMANDS)).toBeUndefined();
});

test('turns fork messages and trust choices into picker rows', () => {
   expect(forkItems({ messages: [{ entryId: 'a', text: 'first\nprompt' }, { entryId: 'b', text: 'second' }] })).toEqual([
      { id: 'b', label: 'second' },
      { id: 'a', label: 'first prompt' },
   ]);
   const trust = trustItems({
      cwd: '/w',
      projectTrusted: false,
      locked: false,
      saved: { choice: 'do_not_trust' },
      choices: [{ choice: 'trust', label: 'Trust', path: '/w' }],
   });
   expect(trust).toEqual({ items: [{ id: 'trust', label: 'Trust', detail: '/w' }], current: 'do_not_trust', locked: false, summary: 'Not trusted: /w' });
});

test('flattens the session tree into prompts and answers, indenting each branch below its branch point', () => {
   const msg = (id: string, role: string, text: string, children: unknown[] = []) => ({
      entry: { type: 'message', id, message: { role, content: [{ type: 'text', text }] } },
      children,
   });
   const tree = {
      leafId: 'a2',
      tree: [msg('u1', 'user', 'start', [msg('a1', 'assistant', 'ok', [msg('u2', 'user', 'left', [msg('a2', 'assistant', 'L')]), msg('u3', 'user', 'right')])])],
   };
   expect(treeItems(tree)).toEqual({
      leaf: 'a2',
      items: [
         { id: 'u1', label: '› start' },
         { id: 'a1', label: '‹ ok' },
         { id: 'u2', label: '  › left' },
         { id: 'a2', label: '  ‹ L' },
         { id: 'u3', label: '  › right' },
      ],
   });
});

test('summarizes the session from get_session_stats', () => {
   const text = sessionSummary(
      { sessionFile: '/s/x.jsonl', sessionId: 'x', totalMessages: 4, userMessages: 2, toolCalls: 1, tokens: { total: 900, input: 800, output: 100 }, cost: 0.0123 },
      'demo'
   );
   expect(text.split('\n')).toEqual([
      'Session "demo"',
      'File: /s/x.jsonl',
      'ID: x',
      'Messages: 4 (2 prompts, 1 tool calls)',
      'Tokens: 900 (input 800, output 100)',
      'Cost: $0.0123',
   ]);
});
