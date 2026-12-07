import { createHash } from 'node:crypto';

/**
 * The Program Resume Protocol (OSC 7577): with the token Tern puts in `OSC7577_TOKEN`, a program reports the
 * command that brings it back, and Tern runs it when it restores the pane after a restart.
 * https://www.superlogical.com/rex/docs/build/program-resume
 */
export type ResumeReport = { readonly argv: readonly string[]; readonly cwd: string } | 'clear';

const base64 = (text: string): string => Buffer.from(text).toString('base64');

export function resumeSequence(token: string, pid: number, time: number, report: ResumeReport): string {
   const what = report === 'clear' ? 'clear=1' : `argv=${report.argv.map(base64).join(',')}:cwd=${base64(report.cwd)}`;
   const body = `pid=${pid}:time=${time}:${what}`;
   const mac = createHash('sha256').update(`${body}:${token}`).digest('hex');
   return `\x1b]7577;${body}:mac=${mac}\x1b\\`;
}

/** omo's arguments with the session it picks (`--session <file>`, `-c`/`--continue`) replaced by `sessionFile`. */
export function resumeArgs(args: readonly string[], sessionFile: string): string[] {
   const kept: string[] = [];
   for (let at = 0; at < args.length; at++) {
      const arg = args[at] ?? '';
      if (arg === '--session') at++;
      else if (arg !== '-c' && arg !== '--continue' && !arg.startsWith('--session=')) kept.push(arg);
   }
   return [...kept, '--session', sessionFile];
}
