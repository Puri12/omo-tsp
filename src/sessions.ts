import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { contentText } from './transcript.ts';

export interface SessionSummary {
   path: string;
   id: string;
   at: number;
   name?: string;
   firstPrompt?: string;
}

/** Enough of a session file to reach its header, its auto title and its first prompt. */
const HEAD_BYTES = 256 * 1024;

const record = (value: unknown): Record<string, unknown> =>
   typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};

export function summarizeSession(path: string, head: string): SessionSummary | undefined {
   let header: Record<string, unknown> | undefined;
   let name: string | undefined;
   let firstPrompt: string | undefined;
   for (const line of head.split('\n')) {
      let entry: Record<string, unknown>;
      try {
         entry = record(JSON.parse(line));
      } catch {
         // The head ends mid-line.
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

export async function listSessions(dir: string): Promise<SessionSummary[]> {
   const files = (await readdir(dir)).filter(file => file.endsWith('.jsonl'));
   const sessions = await Promise.all(
      files.map(async file => {
         const path = join(dir, file);
         return summarizeSession(path, await Bun.file(path).slice(0, HEAD_BYTES).text());
      })
   );
   return sessions.filter((session): session is SessionSummary => session !== undefined).sort((a, b) => b.at - a.at);
}
