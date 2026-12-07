import { expect, test } from 'bun:test';
import { EventEmitter } from 'node:events';
import { ClipboardPaste, PasteFilteredInput, type PastedImage } from '../src/paste.ts';

const b64 = (text: string): string => Buffer.from(text, 'utf8').toString('base64');
const osc = (meta: string, payload?: string): string => `\x1b]5522;${meta}${payload === undefined ? '' : `;${payload}`}\x07`;

function harness() {
   const written: string[] = [];
   const images: PastedImage[] = [];
   const texts: string[] = [];
   const paste = new ClipboardPaste({
      write: data => void written.push(data),
      text: text => void texts.push(text),
      image: image => void images.push(image),
      status: message => {
         throw new Error(message);
      },
   });
   return { paste, written, images, texts };
}

test('an image paste: picks the image type from the listing, asks for it and assembles its chunks', () => {
   const { paste, written, images } = harness();
   paste.handle(osc('type=read:status=OK:pw=c2VjcmV0'));
   paste.handle(osc(`type=read:status=DATA:mime=${b64('text/plain')}`));
   paste.handle(osc(`type=read:status=DATA:mime=${b64('image/png')}`));
   paste.handle(osc('type=read:status=DONE'));
   expect(written).toEqual([osc(`type=read:pw=c2VjcmV0:name=${b64('Paste event')}:mime=${b64('image/png')}`)]);
   const bytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
   paste.handle(osc('type=read:status=OK'));
   paste.handle(osc(`type=read:status=DATA:mime=${b64('image/png')}`, bytes.subarray(0, 3).toString('base64')));
   paste.handle(osc(`type=read:status=DATA:mime=${b64('image/png')}`, bytes.subarray(3).toString('base64')));
   paste.handle(osc('type=read:status=DONE'));
   expect(images).toEqual([{ type: 'image', data: bytes.toString('base64'), mimeType: 'image/png' }]);
});

test('kitty\'s single `.` listing packet and a plain text paste', () => {
   const { paste, written, texts } = harness();
   paste.handle(osc('type=read:status=OK'));
   paste.handle(osc(`type=read:status=DATA:mime=${b64('.')}`, b64('text/plain text/html')));
   paste.handle(osc('type=read:status=DONE'));
   expect(written).toEqual([osc('type=read', b64('text/plain'))]);
   paste.handle(osc('type=read:status=OK'));
   paste.handle(osc(`type=read:status=DATA:mime=${b64('text/plain')}`, b64('안녕 paste')));
   paste.handle(osc('type=read:status=DONE'));
   expect(texts).toEqual(['안녕 paste']);
});

test('the input filter takes packets out, even split across chunks, and passes every other byte through', () => {
   const tty = Object.assign(new EventEmitter(), { isTTY: true, isRaw: false, setRawMode: () => {}, resume: () => {}, pause: () => {} });
   const packets: string[] = [];
   const input = new PasteFilteredInput(tty as unknown as NodeJS.ReadStream, packet => void packets.push(packet));
   const passed: number[] = [];
   input.on('data', chunk => void passed.push(...Buffer.from(chunk as Uint8Array)));
   const packet = osc('type=read:status=OK');
   tty.emit('data', Buffer.from(`a${packet.slice(0, 4)}`, 'utf8'));
   tty.emit('data', Buffer.from(`${packet.slice(4)}한\x1b[A`, 'utf8'));
   expect(packets).toEqual([packet]);
   expect(Buffer.from(passed).toString('utf8')).toBe('a한\x1b[A');
});
