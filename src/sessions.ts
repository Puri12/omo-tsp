import { readdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { contentText, countTaskLogLines, type TaskLogCount } from './transcript.ts';

export interface SessionSummary {
   path: string;
   id: string;
   /** When the session started (its header). */
   at: number;
   /** When the session file last changed: its last activity, which omo's `/resume` lists newest first. */
   modified?: number;
   name?: string;
   firstPrompt?: string;
}

/** Enough of a session file to reach its header, its auto title and its first prompt. */
const HEAD_BYTES = 256 * 1024;
/** The end of a longer file, where a rename made late in the session is. */
const TAIL_BYTES = 64 * 1024;

const record = (value: unknown): Record<string, unknown> =>
   typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};

/** The session's summary from the start of its file and, for a long file, its end (`tail`), where a late name is. */
export function summarizeSession(path: string, head: string, tail = ''): SessionSummary | undefined {
   let header: Record<string, unknown> | undefined;
   let name: string | undefined;
   let firstPrompt: string | undefined;
   for (const line of [...head.split('\n'), ...tail.split('\n')]) {
      let entry: Record<string, unknown>;
      try {
         entry = record(JSON.parse(line));
      } catch {
         // The head ends mid-line, and the tail starts mid-line.
         continue;
      }
      if (entry.type === 'session') header = entry;
      else if (entry.type === 'session_info' && typeof entry.name === 'string') name = entry.name;
      else if (!firstPrompt && entry.type === 'message' && record(entry.message).role === 'user')
         firstPrompt = contentText(record(entry.message).content) || undefined;
   }
   if (typeof header?.id !== 'string') return undefined;
   const at = Date.parse(String(header.timestamp));
   return { path, id: header.id, at: Number.isFinite(at) ? at : 0, name, firstPrompt };
}

/** The saved sessions of a folder, the most recently active first, as omo's `/resume` lists them. */
export async function listSessions(dir: string): Promise<SessionSummary[]> {
   const files = (await readdir(dir)).filter(file => file.endsWith('.jsonl'));
   const sessions = await Promise.all(
      files.map(async (file): Promise<SessionSummary | undefined> => {
         const path = join(dir, file);
         const [info, head] = await Promise.all([stat(path), Bun.file(path).slice(0, HEAD_BYTES).text()]);
         const tail = info.size > HEAD_BYTES ? await Bun.file(path).slice(Math.max(HEAD_BYTES, info.size - TAIL_BYTES)).text() : '';
         const summary = summarizeSession(path, head, tail);
         return summary && { ...summary, modified: info.mtimeMs };
      })
   );
   return sessions
      .filter((session): session is SessionSummary => session !== undefined)
      // Files written within one mtime tick tie; the later-started session goes first then.
      .sort((a, b) => (b.modified ?? b.at) - (a.modified ?? a.at) || b.at - a.at);
}

/** omo's agent folder: the parent of the `sessions` folder that holds `sessionFile`, on any platform. */
export function agentDirOf(sessionFile: string | undefined): string {
   for (let dir = sessionFile && dirname(sessionFile); dir && dirname(dir) !== dir; dir = dirname(dir))
      if (basename(dir) === 'sessions') return dirname(dir);
   return join(homedir(), '.omo', 'agent');
}


/**
 * Whether a `session_replaced` broadcast needs the transcript read again: not while omo-tsp's own replace request is
 * in flight (it reads the session after the reply), nor when the session it names is the one already showing.
 */
export function shouldFollowReplacement(state: { replacing: boolean; current: string | undefined; event: { sessionFile?: unknown } }): boolean {
   if (state.replacing) return false;
   return typeof state.event.sessionFile !== 'string' || state.event.sessionFile !== state.current;
}

const taskLogPaths = new Map<string, string>();

/**
 * A subagent's task log, which omo keeps under its agent folder (the one holding `sessionFile`'s `sessions/`) at
 * `projects/<project>/senpi-task/logs/<task id>.jsonl`; undefined until the child has written one.
 */
export async function readTaskLog(sessionFile: string | undefined, taskId: string): Promise<string | undefined> {
   const path = await taskLogPath(sessionFile, taskId);
   const file = path && Bun.file(path);
   return file && (await file.exists()) ? file.text() : undefined;
}

async function taskLogPath(sessionFile: string | undefined, taskId: string): Promise<string | undefined> {
   let path = taskLogPaths.get(taskId);
   if (!path) {
      const agentDir = agentDirOf(sessionFile);
      for await (const found of new Bun.Glob(`projects/*/senpi-task/logs/${taskId}.jsonl`).scan({ cwd: agentDir, absolute: true })) path = found;
      if (!path) return undefined;
      taskLogPaths.set(taskId, path);
   }
   return path;
}

/** How far a task log has been read, and the tool calls counted up to there. */
export interface TaskLogCursor extends TaskLogCount {
   /** Bytes read so far; always just past a newline, so a line still being written is read again whole. */
   offset: number;
}

export const taskLogCursor = (): TaskLogCursor => ({ offset: 0, tools: 0 });

/**
 * Reads only what a task log gained since `cursor` and adds its finished lines to the count, which a log written
 * for the whole run would otherwise make a full read and parse every tick. A log that shrank (cut or rotated) is
 * counted again from its start. False when there is no log yet.
 */
export async function followTaskLog(sessionFile: string | undefined, taskId: string, cursor: TaskLogCursor): Promise<boolean> {
   const path = await taskLogPath(sessionFile, taskId);
   const file = path && Bun.file(path);
   if (!file || !(await file.exists())) return false;
   if (file.size < cursor.offset) {
      cursor.offset = 0;
      cursor.tools = 0;
      delete cursor.lastTool;
   }
   const bytes = new Uint8Array(await file.slice(cursor.offset).arrayBuffer());
   const end = bytes.lastIndexOf(0x0a) + 1;
   if (!end) return true;
   countTaskLogLines(new TextDecoder().decode(bytes.subarray(0, end)).split('\n'), cursor);
   cursor.offset += end;
   return true;
}

/** Drops what is kept for a task whose log is no longer followed. */
export function forgetTaskLog(taskId: string): void {
   taskLogPaths.delete(taskId);
}
