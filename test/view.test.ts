import { expect, test } from 'bun:test';
import { Tree } from '@stencil-hq/tern';
import { emptyTranscript } from '../src/transcript.ts';
import { COMPOSER_ID, DIALOG_EDITOR_ID, view } from '../src/view.ts';

function ids(tree: Tree): string[] {
   return [tree.id, ...tree.children.flatMap(ids)];
}

test('the focus targets name the editors the view draws', () => {
   const transcript = emptyTranscript();
   transcript.dialogs.push({ id: 'u1', method: 'input', title: 'Name?', text: '', cursor: 0 });
   const dock = new Tree('dock', view({ transcript, draft: { text: '', cursor: 0, images: [] }, ready: true, now: 0, cwd: '/work', blobOf: () => 'blob' }).dock);
   expect(ids(dock)).toContain(COMPOSER_ID);
   expect(ids(dock)).toContain(DIALOG_EDITOR_ID);
});
