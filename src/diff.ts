export interface Hunk {
   oldStart: number;
   newStart: number;
   lines: string[];
}

const LINE = /^([+\- ])\s*(\d+) (.*)$/s;

/**
 * Reads the edit tool's display diff (`+12 text`, `-12 text`, ` 12 text`, and ` ...` between runs, context lines
 * numbered by the old file) into unified hunks.
 */
export function editDiffHunks(diff: string): Hunk[] {
   const hunks: Hunk[] = [];
   let hunk: Hunk | undefined;
   let delta = 0;
   for (const raw of diff.split('\n')) {
      const match = LINE.exec(raw);
      if (!match) {
         hunk = undefined;
         continue;
      }
      const [, marker = ' ', numText = '0', text = ''] = match;
      const n = Number(numText);
      if (!hunk) {
         const oldStart = marker === '+' ? n - delta : n;
         hunk = { oldStart, newStart: oldStart + delta, lines: [] };
         hunks.push(hunk);
      }
      hunk.lines.push(marker + text);
      if (marker === '+') delta++;
      else if (marker === '-') delta--;
   }
   return hunks;
}
