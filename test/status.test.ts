import { expect, test } from 'bun:test';
import { runState, statusSequence, turnEnd } from '../src/status.ts';
import { emptyTranscript } from '../src/transcript.ts';

test('a run reports working, a pending question reports blocked, and a settled turn reports how it ended', () => {
   const t = emptyTranscript();
   expect(runState(t, undefined)).toBe('idle');
   t.working = true;
   expect(runState(t, undefined)).toBe('working');
   t.dialogs.push({ id: 'q', method: 'confirm', title: 'Apply?', message: '' });
   expect(runState(t, undefined)).toBe('blocked');
   t.dialogs.pop();
   t.working = false;
   t.blocks.push({ kind: 'reply', id: 'r1', parts: [], interrupted: false });
   expect(runState(t, turnEnd(t))).toBe('done');
   t.blocks.push({ kind: 'reply', id: 'r2', parts: [], interrupted: false, error: '529 overloaded' });
   expect(runState(t, turnEnd(t))).toBe('error');
});

test('each state is one Program Status report followed by the matching progress sequence', () => {
   expect(statusSequence('working')).toBe('\x1b]7501;state=working:app=omo\x1b\\\x1b]9;4;3\x07');
   expect(statusSequence('done')).toBe('\x1b]7501;state=done:app=omo\x1b\\\x1b]9;4;0;\x07');
   expect(statusSequence('blocked')).toBe('\x1b]7501;state=blocked:kind=question:app=omo\x1b\\\x1b]9;4;4\x07');
});
