import { readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';

const MAX_FILES = 20_000;
const SKIPPED_DIRS = new Set(['.git', 'node_modules']);

/** The folders above each file, so `@src/` can be picked as well as `@src/main.ts`. */
function withFolders(files: readonly string[]): string[] {
   const folders = new Set<string>();
   for (const file of files) for (let at = file.indexOf('/'); at > 0; at = file.indexOf('/', at + 1)) folders.add(file.slice(0, at + 1));
   return [...folders, ...files];
}

function walk(root: string, dir = '', out: string[] = []): string[] {
   let entries: import('node:fs').Dirent[] = [];
   try {
      entries = readdirSync(resolve(root, dir), { withFileTypes: true });
   } catch {
      return out;
   }
   for (const entry of entries) {
      if (out.length >= MAX_FILES) break;
      const path = `${dir}${entry.name}`;
      if (entry.isDirectory()) {
         if (!SKIPPED_DIRS.has(entry.name)) walk(root, `${path}/`, out);
      } else out.push(path);
   }
   return out;
}

async function gitList(cwd: string, args: readonly string[]): Promise<string[] | undefined> {
   const git = Bun.spawn(['git', 'ls-files', ...args], { cwd, stdout: 'pipe', stderr: 'ignore' });
   const [listed, code] = await Promise.all([new Response(git.stdout).text(), git.exited]);
   return code === 0 ? listed.split('\n').filter(Boolean) : undefined;
}

/**
 * The project's files for `@` mentions: git's tracked and unignored files still on disk (`--cached` keeps listing a
 * tracked file deleted from the work tree), else a walk that skips `.git` and `node_modules`.
 */
export async function projectFiles(cwd: string): Promise<string[]> {
   const [listed, deleted] = await Promise.all([gitList(cwd, ['--cached', '--others', '--exclude-standard']), gitList(cwd, ['--deleted'])]);
   if (!listed) return withFolders(walk(cwd));
   const gone = new Set(deleted);
   return withFolders([...new Set(listed)].filter(file => !gone.has(file)).slice(0, MAX_FILES));
}

/** The entries of the folder a typed path points into whose names continue it; folders end in `/`. */
export function pathEntries(word: string, cwd: string): string[] {
   const slash = word.lastIndexOf('/');
   const folder = word.slice(0, slash + 1);
   const prefix = word.slice(slash + 1);
   const expanded = folder.startsWith('~/') ? `${homedir()}${folder.slice(1)}` : folder;
   let entries: import('node:fs').Dirent[] = [];
   try {
      entries = readdirSync(resolve(cwd, expanded || '.'), { withFileTypes: true });
   } catch {
      return [];
   }
   return entries
      .filter(entry => entry.name.startsWith(prefix) && (prefix.startsWith('.') || !entry.name.startsWith('.')))
      .map(entry => `${folder}${entry.name}${entry.isDirectory() ? '/' : ''}`)
      .sort();
}
