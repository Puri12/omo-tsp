import { readdirSync, readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

/** Session options omo-tsp takes, with how many values follow each. */
const CHAT_OPTIONS = new Map([['-c', 0], ['--continue', 0], ['-r', 0], ['--resume', 0], ['--session', 1], ['--model', 1], ['--provider', 1], ['--thinking', 1]]);
/** The ones that open a saved session, which omo claims before it loads extensions. */
const SAVED_SESSION = new Set(['-c', '--continue', '-r', '--resume', '--session']);

export type ChatArgs = { readonly args: string[]; readonly savedSession: boolean };

/**
 * omo's arguments when they only open a chat, without the `--extension <bundled>` its launcher adds; undefined for
 * anything else (a message, `-p`, `--mode`, a subcommand), which omo runs itself. The options that pick a saved
 * session are left out of `args`: the claimed session replaces them.
 */
export function chatArgs(argv: readonly string[], bundled: string | undefined): ChatArgs | undefined {
   const args: string[] = [];
   let savedSession = false;
   for (let i = 0; i < argv.length; i++) {
      const arg = argv[i]!;
      if (arg === '--extension' && bundled !== undefined && argv[i + 1] === bundled) {
         i++;
         continue;
      }
      const values = CHAT_OPTIONS.get(arg);
      if (values === undefined || i + values >= argv.length) return undefined;
      if (SAVED_SESSION.has(arg)) savedSession = true;
      else args.push(...argv.slice(i, i + 1 + values));
      i += values;
   }
   return { args, savedSession };
}

export type Claim = { readonly path: string; readonly sessionFile: string };

const names = (dir: string): string[] => {
   try {
      return readdirSync(dir);
   } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' || code === 'ENOTDIR') return [];
      throw error;
   }
};

/**
 * The saved session process `pid` claimed at start (`<folder>/session-holders/<id>/start.claim`). An exec keeps the
 * pid, so the claim would outlive omo and make the next omo refuse the session as open elsewhere.
 */
export function findClaim(sessionsDir: string, pid: number): Claim | undefined {
   for (const folder of names(sessionsDir)) {
      const dir = join(sessionsDir, folder);
      for (const holder of names(join(dir, 'session-holders'))) {
         const path = join(dir, 'session-holders', holder, 'start.claim');
         let owner: unknown;
         try {
            owner = (JSON.parse(readFileSync(path, 'utf8')) as { pid?: unknown }).pid;
         } catch {
            continue;
         }
         if (owner !== pid) continue;
         const file = names(dir).find(name => name.endsWith(`_${decodeURIComponent(holder)}.jsonl`));
         if (file) return { path, sessionFile: join(dir, file) };
      }
   }
   return undefined;
}

export type Launch = { readonly file: string; readonly argv: string[]; readonly env: Record<string, string> };

/**
 * How to replace this omo with omo-tsp, or undefined to leave omo as it is. omo's own binary runs omo-tsp
 * (`BUN_BE_BUN`), so no separate Bun is needed. `OMO_TSP_ACTIVE` keeps the omo that omo-tsp starts from handing
 * over again.
 */
export function planLaunch(argv: readonly string[], env: NodeJS.ProcessEnv, execPath: string, pid: number, main: string): (Launch & { claim?: Claim }) | undefined {
   if (env.OMO_TSP === '0' || env.OMO_TSP_ACTIVE || !env.TERN_PANE) return undefined;
   const chat = chatArgs(argv, env.OMO_PACKAGE_DIR && join(env.OMO_PACKAGE_DIR, 'plugin'));
   if (!chat) return undefined;
   const claim = chat.savedSession && env.SENPI_CODING_AGENT_DIR ? findClaim(join(env.SENPI_CODING_AGENT_DIR, 'sessions'), pid) : undefined;
   if (chat.savedSession && !claim) return undefined;
   // The installed omo, not `execPath` (its unpacked runtime): omo's self-update overwrites the file it was started from.
   const next: Record<string, string> = { OMO_TSP_COMMAND: env.OMO_INSTALLED_LAUNCHER ?? execPath };
   for (const [name, value] of Object.entries(env)) if (value !== undefined) next[name] = value;
   return {
      file: execPath,
      argv: [execPath, main, ...chat.args, ...(claim ? ['--session', claim.sessionFile] : [])],
      env: { ...next, OMO_TSP_ACTIVE: '1', BUN_BE_BUN: '1' },
      ...(claim ? { claim } : {}),
   };
}

export function releaseClaim(claim: Claim): void {
   unlinkSync(claim.path);
}
