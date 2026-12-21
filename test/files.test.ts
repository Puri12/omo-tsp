import { afterAll, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathEntries, projectFiles } from '../src/files.ts';

const root = mkdtempSync(join(tmpdir(), 'omo-tsp-files-'));
for (const file of ['src/main.ts', 'src/picker.ts', 'README.md', '.env', 'node_modules/x/index.js']) {
   mkdirSync(join(root, file, '..'), { recursive: true });
   writeFileSync(join(root, file), '');
}
afterAll(() => rmSync(root, { recursive: true, force: true }));

test('lists the project for @ mentions with its folders, leaving node_modules out', async () => {
   expect((await projectFiles(root)).sort()).toEqual(['.env', 'README.md', 'src/', 'src/main.ts', 'src/picker.ts']);
});

test('leaves out a tracked file deleted from the work tree', async () => {
   const repo = mkdtempSync(join(tmpdir(), 'omo-tsp-git-'));
   try {
      for (const file of ['kept.ts', 'gone/old.ts']) {
         mkdirSync(join(repo, file, '..'), { recursive: true });
         writeFileSync(join(repo, file), '');
      }
      for (const args of [['init', '-q'], ['add', '.']]) expect(Bun.spawnSync(['git', ...args], { cwd: repo }).exitCode).toBe(0);
      rmSync(join(repo, 'gone'), { recursive: true });
      writeFileSync(join(repo, 'new.ts'), '');
      expect((await projectFiles(repo)).sort()).toEqual(['kept.ts', 'new.ts']);
   } finally {
      rmSync(repo, { recursive: true, force: true });
   }
});

test('completes a typed path from its folder, hiding dotfiles unless the name starts with a dot', () => {
   expect(pathEntries('src/p', root)).toEqual(['src/picker.ts']);
   expect(pathEntries('src/', root)).toEqual(['src/main.ts', 'src/picker.ts']);
   expect(pathEntries('./', root)).toEqual(['./README.md', './node_modules/', './src/']);
   expect(pathEntries('./.e', root)).toEqual(['./.env']);
   expect(pathEntries('nope/x', root)).toEqual([]);
});
