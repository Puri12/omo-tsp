import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { argumentChoices, extensionCommand } from '../src/arguments.ts';
import { hostImports } from '../src/completion-host.ts';

const fixture = join(import.meta.dir, 'fixtures/completion-extension/index.ts');
const commands = {
   commands: [
      { name: 'flavor', description: 'Pick a flavor', source: 'extension', sourceInfo: { path: fixture, scope: 'user' } },
      { name: 'plain', source: 'extension', sourceInfo: { path: fixture, scope: 'project' } },
      { name: 'goal', source: 'extension', sourceInfo: { path: '<builtin:goal>', scope: 'system' } },
      { name: 'memory', source: 'extension', sourceInfo: { path: '/omo/plugin/extensions/omo.js', scope: 'system' } },
      { name: 'fix-tests', source: 'prompt', sourceInfo: { path: '/p/fix-tests.md', scope: 'project' } },
   ],
};

test('finds the installed extension behind a command, leaving omo and prompt commands to omo', () => {
   expect(extensionCommand(commands, 'flavor')).toEqual({ name: 'flavor', description: 'Pick a flavor', path: fixture });
   expect(extensionCommand(commands, 'goal')).toBeUndefined();
   expect(extensionCommand(commands, 'memory')).toBeUndefined();
   expect(extensionCommand(commands, 'fix-tests')).toBeUndefined();
});

test('reads the argument list from the extension itself, with omo packages it cannot import here', async () => {
   const flavor = extensionCommand(commands, 'flavor');
   const plain = extensionCommand(commands, 'plain');
   if (!flavor || !plain) throw new Error('expected both fixture commands');
   expect(await argumentChoices(flavor)).toEqual([
      { id: 'vanilla', label: 'vanilla', detail: 'vanilla flavor' },
      { id: 'mint', label: 'mint', detail: 'mint flavor' },
      { id: 'mango', label: 'mango', detail: 'mango flavor' },
   ]);
   expect(await argumentChoices(plain)).toEqual([]);
});

test('collects the names each omo package import takes', () => {
   const imports = hostImports([
      `import { DynamicBorder, type ExtensionAPI as Api } from "@earendil-works/pi-coding-agent";\nimport { join } from "node:path";`,
      `import type { TUI } from '@earendil-works/pi-tui';`,
   ]);
   expect([...imports].map(([specifier, names]) => [specifier, [...names]])).toEqual([
      ['@earendil-works/pi-coding-agent', ['DynamicBorder', 'ExtensionAPI']],
      ['@earendil-works/pi-tui', ['TUI']],
   ]);
});
