import { describe, expect, test } from 'bun:test';
import { Tree, type Node } from '@stencil-hq/tern';
import { openComment, parseQuestions, pickChoice, questionDialog, questionResponse, setQuestionStep } from '../src/questions.ts';
import { shouldFollowReplacement } from '../src/sessions.ts';
import { applyUiRequest, emptyTranscript, type Transcript } from '../src/transcript.ts';
import type { RpcEvent } from '../src/rpc.ts';
import { DIALOG_EDITOR_ID, view, type ViewState } from '../src/view.ts';

const ev = (event: object): RpcEvent => event as RpcEvent;
const render = (transcript: Transcript, extra: Partial<ViewState> = {}) => {
   const v = view({ transcript, draft: { text: '', cursor: 0, images: [] }, ready: true, now: 10_000, cwd: '/work', blobOf: () => 'blob', ...extra });
   const json = (region: string, node: Node | null): string => (node ? JSON.stringify(new Tree(region, node)) : '');
   return { main: json('main', v.main), dock: json('dock', v.dock) };
};
describe('session_replaced (#13)', () => {
   test('reads the session an extension swapped in', () => {
      expect(shouldFollowReplacement({ replacing: false, current: '/s/a.jsonl', event: { sessionFile: '/s/b.jsonl' } })).toBe(true);
      expect(shouldFollowReplacement({ replacing: false, current: undefined, event: { sessionFile: '/s/b.jsonl' } })).toBe(true);
   });

   test('a swap to an unsaved session is followed', () => {
      expect(shouldFollowReplacement({ replacing: false, current: '/s/a.jsonl', event: {} })).toBe(true);
   });

   test('ignores its own replace request, which reads the session after the reply', () => {
      expect(shouldFollowReplacement({ replacing: true, current: '/s/a.jsonl', event: { sessionFile: '/s/b.jsonl' } })).toBe(false);
   });

   test('ignores a late broadcast for the session already showing', () => {
      expect(shouldFollowReplacement({ replacing: false, current: '/s/b.jsonl', event: { sessionFile: '/s/b.jsonl' } })).toBe(false);
   });
});

describe('question comment (#14)', () => {
   const raw = [
      { id: 'db', header: 'Database', question: 'Which database?', options: [{ label: 'PostgreSQL' }, { label: 'SQLite' }] },
      { id: 'parts', header: 'Parts', question: 'Which parts?', options: [{ label: 'API' }, { label: 'UI' }], multiSelect: true },
   ];
   const answered = () => {
      const dialog = questionDialog('q1', 'Setup', parseQuestions(raw));
      pickChoice(dialog, 1);
      setQuestionStep(dialog, 1);
      pickChoice(dialog, 0);
      openComment(dialog);
      return dialog;
   };

   test('sends the answers alone when no comment was written', () => {
      expect(questionResponse(answered())).toEqual({ id: 'q1', answers: { db: { selected: ['SQLite'] }, parts: { selected: ['API'] } } });
   });

   test('sends a written comment, trimmed, with the answers', () => {
      const dialog = answered();
      dialog.comment = { text: '  keep it small \n', cursor: 0 };
      expect(questionResponse(dialog)).toEqual({ id: 'q1', answers: { db: { selected: ['SQLite'] }, parts: { selected: ['API'] } }, comment: 'keep it small' });
   });

   test('leaves out a comment of only whitespace, which omo would not count', () => {
      const dialog = answered();
      dialog.comment = { text: ' \n\t', cursor: 0 };
      expect(questionResponse(dialog)).not.toHaveProperty('comment');
   });

   test('the comment step draws the answers and an editor instead of the questions node', () => {
      const t = emptyTranscript();
      applyUiRequest(t, ev({ type: 'extension_ui_request', id: 'q1', method: 'question', questions: raw }));
      const dialog = t.dialogs[0];
      if (dialog?.method !== 'question') throw new Error('no question dialog');
      expect(render(t).dock).toContain('"k":"questions"');
      pickChoice(dialog, 0);
      openComment(dialog);
      dialog.comment = { text: 'note', cursor: 4 };
      const { dock } = render(t);
      expect(dock).not.toContain('"k":"questions"');
      expect(dock).toContain(`"${DIALOG_EDITOR_ID}"`);
      expect(dock).toContain('"text":"note"');
      expect(dock).toContain('PostgreSQL');
      expect(dock).toContain('Enter to send · Esc to skip the comment');
   });
});
