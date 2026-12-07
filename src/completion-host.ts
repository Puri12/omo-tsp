/**
 * Asks an omo extension for one command's argument completions, which omo's rpc mode does not expose.
 *
 * Run as `bun completion-host.ts <extension path> <command> [prefix]`; prints `{"items": [...]}` or `{"items": null}`
 * and exits. The extension is loaded with an inert `pi` API and inert omo packages, so only its
 * `getArgumentCompletions` does real work; running in its own short-lived process keeps whatever the extension
 * starts at load time (timers, sockets, hooks) out of omo-tsp.
 */
import { plugin } from 'bun';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** A value that absorbs any use: every property, call, construction or coercion yields an inert value again. */
const inert: unknown = new Proxy(function () {}, {
   get: (_target, key) => (key === Symbol.toPrimitive ? () => '' : key === 'then' ? undefined : inert),
   apply: () => inert,
   construct: () => inert as object,
});

/** omo bundles these packages inside its binary, so an extension's imports of them cannot resolve here. */
const HOST_PACKAGE = /^(@(earendil-works|mariozechner|code-yeongyu)\/[^"']+|@sinclair\/typebox|typebox)$/;
const IMPORT = /import\s+(?:type\s+)?([^;]*?)\s+from\s+["']([^"']+)["']/g;
const SOURCE_FILE = /\.(ts|js|mts|mjs)$/;

function* sourceFiles(dir: string, depth = 0): Generator<string> {
   if (depth > 4) return;
   let entries: import('node:fs').Dirent[] = [];
   try {
      entries = readdirSync(dir, { withFileTypes: true });
   } catch {
      return;
   }
   for (const entry of entries) {
      if (entry.isDirectory() && entry.name !== 'node_modules' && !entry.name.startsWith('.')) yield* sourceFiles(join(dir, entry.name), depth + 1);
      else if (entry.isFile() && SOURCE_FILE.test(entry.name)) yield join(dir, entry.name);
   }
}

/** Every omo package the extension's sources import, with the names each import takes from it. */
export function hostImports(sources: Iterable<string>): Map<string, Set<string>> {
   const imports = new Map<string, Set<string>>();
   for (const source of sources)
      for (const [, clause = '', specifier = ''] of source.matchAll(IMPORT)) {
         if (!HOST_PACKAGE.test(specifier)) continue;
         const names = imports.get(specifier) ?? new Set<string>();
         imports.set(specifier, names);
         for (const part of (/\{([^}]*)\}/.exec(clause)?.[1] ?? '').split(',')) {
            const name = part.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0]?.trim();
            if (name && /^[A-Za-z_$][\w$]*$/.test(name)) names.add(name);
         }
      }
   return imports;
}

const stubHostPackages = (extension: string): void => {
   const sources = [...sourceFiles(dirname(extension))].map(file => readFileSync(file, 'utf8'));
   const imports = hostImports(sources);
   plugin({
      name: 'omo-host-packages',
      setup(build) {
         for (const [specifier, names] of imports)
            build.module(specifier, () => ({ loader: 'object', exports: Object.fromEntries([['default', inert], ...[...names].map(name => [name, inert])]) }));
      },
   });
};

interface Completion {
   value: string;
   label?: string;
   description?: string;
}

type Completer = { getArgumentCompletions?: (prefix: string) => unknown };

async function complete(path: string, command: string, prefix: string): Promise<Completion[] | null> {
   const registered = new Map<string, Completer>();
   const pi = new Proxy(
      { registerCommand: (name: string, options: Completer) => void registered.set(name, options) },
      { get: (target, key) => (key in target ? target[key as keyof typeof target] : inert) }
   );
   stubHostPackages(path);
   const module = (await import(path)) as { default?: unknown };
   if (typeof module.default === 'function') await module.default(pi);
   const result = await registered.get(command)?.getArgumentCompletions?.(prefix);
   if (!Array.isArray(result)) return null;
   return result.flatMap(raw => {
      const item = raw as Partial<Completion> | null;
      if (typeof item?.value !== 'string') return [];
      return [{ value: item.value, label: typeof item.label === 'string' ? item.label : undefined, description: typeof item.description === 'string' ? item.description : undefined }];
   });
}

if (import.meta.main) {
   const [path, command, prefix = ''] = process.argv.slice(2);
   const items = path && command ? await complete(path, command, prefix).catch(() => null) : null;
   process.stdout.write(`${JSON.stringify({ items })}\n`);
   process.exit(0);
}
