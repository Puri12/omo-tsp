import type { Transcript } from './transcript.ts';

/**
 * What the pane's program is doing, reported to Tern the way omp does: the Program Status sequence (OSC 7501)
 * and the progress sequence (OSC 9;4). Without them Tern keeps the tab marked busy for as long as the `omo`
 * shell command runs, finished turns included.
 */
export type RunState = 'idle' | 'working' | 'blocked' | 'done' | 'error';
export type TurnEnd = 'done' | 'error';

const PROGRESS = { working: '\x1b]9;4;3\x07', blocked: '\x1b]9;4;4\x07', clear: '\x1b]9;4;0;\x07' } as const;

export const CLEAR_STATUS = `\x1b]7501;state=clear\x1b\\${PROGRESS.clear}`;

export function runState(t: Transcript, lastTurn: TurnEnd | undefined): RunState {
   if (t.dialogs.length) return 'blocked';
   if (t.working) return 'working';
   return lastTurn ?? 'idle';
}

export function turnEnd(t: Transcript): TurnEnd {
   const reply = t.blocks.findLast(block => block.kind === 'reply');
   return reply?.kind === 'reply' && reply.error ? 'error' : 'done';
}

export function statusSequence(state: RunState): string {
   const report = state === 'blocked' ? 'state=blocked:kind=question' : `state=${state}`;
   const progress = state === 'working' ? PROGRESS.working : state === 'blocked' ? PROGRESS.blocked : PROGRESS.clear;
   return `\x1b]7501;${report}:app=omo\x1b\\${progress}`;
}
