import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { planLaunch, releaseClaim } from './handoff.ts';

type Omo = { on(event: 'session_start', handler: (event: unknown, ctx: { ui: { notify(message: string, type: 'warning'): void } }) => void): unknown };

/** The omo extension: in a Tern pane, a plain `omo` becomes omo-tsp before omo draws its own screen. */
export default function (omo: Omo): void {
   // Windows cannot replace a running process, so omo keeps its own screen there.
   if (process.platform === 'win32' || !process.execve || !process.stdin.isTTY || !process.stdout.isTTY) return;
   const main = fileURLToPath(new URL('main.ts', import.meta.url));
   const launch = planLaunch(process.argv.slice(2), process.env, process.execPath, process.pid, main);
   if (!launch) return;
   try {
      createRequire(main).resolve('@stencil-hq/tern');
   } catch {
      const folder = dirname(dirname(main));
      omo.on('session_start', (_event, ctx) => ctx.ui.notify(`omo-tsp is not ready: run \`bun install\` in ${folder}, then start omo again.`, 'warning'));
      return;
   }
   if (launch.claim) releaseClaim(launch.claim);
   process.execve(launch.file, launch.argv, launch.env);
}
