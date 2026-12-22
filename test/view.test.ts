import { expect, test } from 'bun:test';
import { Tree } from '@stencil-hq/tern';
import { emptyTranscript } from '../src/transcript.ts';
import { COMPOSER_ID, DEQUEUE_ACTION_PREFIX, DIALOG_EDITOR_ID, EDIT_QUEUED_ACTION_PREFIX, view } from '../src/view.ts';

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

test('renders read output, widgets and subagent cost in the native view', () => {
   const transcript = emptyTranscript();
   transcript.subagentCost = 1.27;
   transcript.stats.cost = 0.38;
   transcript.widgets.set('plan', { key: 'plan', lines: ['Plan ready'], placement: 'aboveEditor' });
   transcript.blocks.push({ kind: 'tool', id: 'read-1', name: 'read', args: { path: 'README.md' }, status: 'done', output: '# omo-tsp', details: undefined });
   const tree = new Tree('main', view({ transcript, draft: { text: '', cursor: 0, images: [] }, ready: true, now: 0, cwd: '/work', blobOf: () => 'blob' }).main);
   const dock = new Tree('dock', view({ transcript, draft: { text: '', cursor: 0, images: [] }, ready: true, now: 0, cwd: '/work', blobOf: () => 'blob' }).dock);
   const serialized = JSON.stringify({ main: tree, dock });
   expect(serialized).toContain('# omo-tsp');
   expect(serialized).toContain('Plan ready');
   expect(serialized).toContain('(+$1.27)');
});

test('a written file counts its lines, not the newline that ends it', () => {
   const transcript = emptyTranscript();
   transcript.blocks.push({ kind: 'tool', id: 'write-1', name: 'write', args: { path: 'notes.md', content: 'one\ntwo\n' }, status: 'done', output: '' });
   const main = JSON.stringify(new Tree('main', view({ transcript, draft: { text: '', cursor: 0, images: [] }, ready: true, now: 0, cwd: '/work', blobOf: () => 'blob' }).main));
   expect(main).toContain('+2');
   expect(main).not.toContain('+3');
});

test('queued messages show above the composer with their mode and a remove action', () => {
   const transcript = emptyTranscript();
   transcript.queue = [
      { id: 'q_1', text: 'also check the logs', mode: 'steer' },
      { id: 'q_2', text: 'then write the summary', mode: 'followUp' },
   ];
   const dock = JSON.stringify(new Tree('dock', view({ transcript, draft: { text: '', cursor: 0, images: [] }, ready: true, now: 0, cwd: '/work', blobOf: () => 'blob' }).dock));
   expect(dock).toContain('"chatPart":"queue"');
   expect(dock).toContain('Steer');
   expect(dock).toContain('After turn');
   expect(dock).toContain('then write the summary');
   expect(dock).toContain(`${DEQUEUE_ACTION_PREFIX}q_2`);
   expect(dock).toContain(`${EDIT_QUEUED_ACTION_PREFIX}q_2`);
   const editing = JSON.stringify(new Tree('dock', view({ transcript, draft: { text: 'then write it', cursor: 0, images: [] }, ready: true, now: 0, cwd: '/work', blobOf: () => 'blob', editingQueued: 'q_2' }).dock));
   expect(editing).toContain('Editing in the composer');
   expect(editing).not.toContain('then write the summary');
   transcript.queue = [];
   expect(JSON.stringify(new Tree('dock', view({ transcript, draft: { text: '', cursor: 0, images: [] }, ready: true, now: 0, cwd: '/work', blobOf: () => 'blob' }).dock))).not.toContain('"chatPart":"queue"');
});

test('a Write of an SVG and a Read that returned an image show the picture in their card', () => {
   const transcript = emptyTranscript();
   const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><text x="1" y="9">A</text></svg>';
   transcript.blocks.push(
      { kind: 'tool', id: 'w1', name: 'write', args: { path: 'docs/a.svg', content: svg }, status: 'done', output: 'Wrote', details: undefined },
      { kind: 'tool', id: 'w2', name: 'write', args: { path: 'docs/a.md', content: '# A' }, status: 'done', output: 'Wrote', details: undefined },
      { kind: 'tool', id: 'r1', name: 'read', args: { path: 'logo.png' }, status: 'done', output: '', details: undefined, images: [{ data: 'iVBO', mimeType: 'image/png' }] }
   );
   const seen: string[] = [];
   const blobOf = (image: { data: string; mimeType: string }): string => {
      seen.push(`${image.mimeType}:${image.mimeType === 'image/svg+xml' ? Buffer.from(image.data, 'base64').toString() : image.data}`);
      return `blob${seen.length}`;
   };
   const main = JSON.stringify(new Tree('main', view({ transcript, draft: { text: '', cursor: 0, images: [] }, ready: true, now: 0, cwd: '/work', blobOf }).main));
   expect(seen).toEqual([`image/svg+xml:${svg}`, 'image/png:iVBO']);
   expect(main).toContain('"blob":"blob1"');
   expect(main).toContain('"blob":"blob2"');
});
