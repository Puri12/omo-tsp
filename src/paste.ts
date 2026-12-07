/**
 * Clipboard pastes over the kitty clipboard protocol's paste events (OSC 5522), which is how Tern hands a
 * program a pasted image: with mode `?5522h` on, a paste arrives as a MIME listing, the program asks for one
 * type, and the bytes follow base64-chunked. Ported from oh-my-pi's `coding-agent/src/utils/enhanced-paste.ts`
 * (MIT), reduced to images and plain text.
 */
import type { TermInput } from '@stencil-hq/tern';

const PREFIX = '\x1b]5522;';
const BEL = '\x07';
const ST = '\x1b\\';
const IMAGE_MIMES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] as const;
const TEXT_MIME = 'text/plain';
const LISTING_TARGET = '.';
const PASTE_EVENT_NAME = Buffer.from('Paste event', 'utf8').toString('base64');

export const ENABLE_PASTE_EVENTS = '\x1b[?5522h';
export const DISABLE_PASTE_EVENTS = '\x1b[?5522l';

export interface PastedImage {
   readonly type: 'image';
   readonly data: string;
   readonly mimeType: string;
}

export interface PasteHandlers {
   write(data: string): void;
   text(text: string): void;
   image(image: PastedImage): void;
   status(message: string): void;
}

type State =
   | { phase: 'listing'; mimes: string[]; dotPayload: boolean; pw?: string; loc?: string }
   | { phase: 'reading'; mimeType: string; chunks: string[] };

const decode = (value: string): string => Buffer.from(value, 'base64').toString('utf8');

function parse(packet: string): { meta: Map<string, string>; payload: string } {
   const body = packet.slice(PREFIX.length, packet.endsWith(BEL) ? -BEL.length : -ST.length);
   const sep = body.indexOf(';');
   const meta = new Map<string, string>();
   for (const part of (sep < 0 ? body : body.slice(0, sep)).split(':')) {
      const eq = part.indexOf('=');
      if (eq > 0) meta.set(part.slice(0, eq), part.slice(eq + 1));
   }
   return { meta, payload: sep < 0 ? '' : body.slice(sep + 1) };
}

export class ClipboardPaste {
   #state: State | undefined;
   readonly #handlers: PasteHandlers;

   constructor(handlers: PasteHandlers) {
      this.#handlers = handlers;
   }

   handle(packet: string): void {
      const { meta, payload } = parse(packet);
      if (meta.get('type') !== 'read') return;
      const status = meta.get('status');
      if (status === 'OK') {
         if (this.#state?.phase !== 'reading')
            this.#state = { phase: 'listing', mimes: [], dotPayload: false, pw: meta.get('pw'), loc: meta.get('loc') === 'primary' ? 'primary' : undefined };
      } else if (status === 'DATA') {
         this.#data(meta, payload);
      } else if (status === 'DONE') {
         this.#done();
      } else if (status) {
         this.#state = undefined;
         this.#handlers.status(`Paste failed: ${status}`);
      }
   }

   #data(meta: Map<string, string>, payload: string): void {
      const state = this.#state;
      const encoded = meta.get('mime');
      if (!state || !encoded) return;
      const mime = decode(encoded);
      if (state.phase === 'reading') {
         if (mime === state.mimeType && payload) state.chunks.push(payload);
         return;
      }
      // Kitty lists every type in one DATA packet for the `.` target; the 5522 spec sends one packet per type.
      if (mime === LISTING_TARGET) {
         if (!payload) return;
         state.dotPayload = true;
         state.mimes.push(...decode(payload).split(/\s+/).filter(m => m && m !== LISTING_TARGET));
      } else {
         state.mimes.push(mime);
      }
   }

   #done(): void {
      const state = this.#state;
      if (!state) return;
      if (state.phase === 'listing') return this.#request(state);
      this.#state = undefined;
      const bytes = Buffer.concat(state.chunks.map(chunk => Buffer.from(chunk, 'base64')));
      if (bytes.byteLength === 0) return this.#handlers.status('The clipboard paste was empty');
      if (state.mimeType === TEXT_MIME) this.#handlers.text(bytes.toString('utf8'));
      else this.#handlers.image({ type: 'image', data: bytes.toString('base64'), mimeType: state.mimeType });
   }

   #request(listing: Extract<State, { phase: 'listing' }>): void {
      const mimeType = IMAGE_MIMES.find(m => listing.mimes.includes(m)) ?? (listing.mimes.includes(TEXT_MIME) ? TEXT_MIME : undefined);
      if (!mimeType) {
         this.#state = undefined;
         return this.#handlers.status('The clipboard has no text or image this chat can take');
      }
      this.#state = { phase: 'reading', mimeType, chunks: [] };
      const encoded = Buffer.from(mimeType, 'utf8').toString('base64');
      const meta = ['type=read'];
      if (listing.loc) meta.push(`loc=${listing.loc}`);
      if (listing.pw) meta.push(`pw=${listing.pw}`, `name=${PASTE_EVENT_NAME}`);
      if (listing.dotPayload) this.#handlers.write(`${PREFIX}${meta.join(':')};${encoded}${BEL}`);
      else this.#handlers.write(`${PREFIX}${meta.join(':')}:mime=${encoded}${BEL}`);
   }
}

type Listener = (chunk: Uint8Array | string) => void;

/**
 * The tty's input with OSC 5522 packets taken out before the SDK reads it (its parser knows only TSP and would
 * decode them as keys); everything else passes through unchanged and in order.
 */
export class PasteFilteredInput implements TermInput {
   readonly #input: NodeJS.ReadStream;
   readonly #onPacket: (packet: string) => void;
   readonly #listeners = new Set<Listener>();
   #pending = '';

   constructor(input: NodeJS.ReadStream, onPacket: (packet: string) => void) {
      this.#input = input;
      this.#onPacket = onPacket;
      input.on('data', chunk => this.#feed(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('latin1')));
   }

   get isTTY(): boolean {
      return this.#input.isTTY === true;
   }

   get isRaw(): boolean {
      return this.#input.isRaw === true;
   }

   setRawMode(mode: boolean): unknown {
      return this.#input.setRawMode?.(mode);
   }

   resume(): unknown {
      return this.#input.resume();
   }

   pause(): unknown {
      return this.#input.pause();
   }

   on(_event: 'data', listener: Listener): unknown {
      this.#listeners.add(listener);
      return this;
   }

   off(_event: 'data', listener: Listener): unknown {
      this.#listeners.delete(listener);
      return this;
   }

   /** Works on latin1 strings so every byte maps to one code unit and passes through unchanged. */
   #feed(data: string): void {
      let text = this.#pending + data;
      this.#pending = '';
      let out = '';
      for (;;) {
         const start = text.indexOf(PREFIX);
         if (start < 0) {
            const hold = partialPrefix(text);
            out += text.slice(0, text.length - hold);
            this.#pending = text.slice(text.length - hold);
            break;
         }
         out += text.slice(0, start);
         const rest = text.slice(start);
         const bel = rest.indexOf(BEL);
         const st = rest.indexOf(ST);
         const end = bel < 0 ? st : st < 0 ? bel : Math.min(bel, st);
         if (end < 0) {
            this.#pending = rest;
            break;
         }
         const length = end + (end === bel ? BEL.length : ST.length);
         this.#onPacket(Buffer.from(rest.slice(0, length), 'latin1').toString('utf8'));
         text = rest.slice(length);
      }
      if (!out) return;
      const bytes = Buffer.from(out, 'latin1');
      for (const listener of this.#listeners) listener(bytes);
   }
}

/** How many trailing characters could start an OSC 5522 packet the next chunk completes. */
function partialPrefix(text: string): number {
   for (let n = Math.min(PREFIX.length - 1, text.length); n > 0; n--) if (PREFIX.startsWith(text.slice(text.length - n))) return n;
   return 0;
}
