import type { Key } from '@stencil-hq/tern';

export interface Editable {
   text: string;
   cursor: number;
}

function step(text: string, cursor: number, direction: -1 | 1): number {
   if (direction === 1) return Math.min(text.length, cursor + ((text.codePointAt(cursor) ?? 0) > 0xffff ? 2 : 1));
   const last = text.charCodeAt(cursor - 1);
   const first = text.charCodeAt(cursor - 2);
   return Math.max(0, cursor - (last >= 0xdc00 && last <= 0xdfff && first >= 0xd800 && first <= 0xdbff ? 2 : 1));
}

/** Applies an editing key to a field (adapted from the tern-sdk chat example); Enter submission is the caller's. */
export function editDraft(draft: Editable, key: Key): void {
   const { text, cursor } = draft;
   if (key.name === 'backspace' && cursor > 0) {
      draft.cursor = step(text, cursor, -1);
      draft.text = text.slice(0, draft.cursor) + text.slice(cursor);
   } else if (key.name === 'delete') {
      draft.text = text.slice(0, cursor) + text.slice(step(text, cursor, 1));
   } else if (key.name === 'left') {
      draft.cursor = step(text, cursor, -1);
   } else if (key.name === 'right') {
      draft.cursor = step(text, cursor, 1);
   } else if (key.name === 'home' || (key.ctrl && key.name === 'a')) {
      draft.cursor = text.lastIndexOf('\n', cursor - 1) + 1;
   } else if (key.name === 'end' || (key.ctrl && key.name === 'e')) {
      const end = text.indexOf('\n', cursor);
      draft.cursor = end < 0 ? text.length : end;
   } else if (key.ctrl && key.name === 'u') {
      draft.text = text.slice(cursor);
      draft.cursor = 0;
   } else if (!key.ctrl && !key.meta) {
      const inserted = key.name === 'enter' ? '\n' : key.text;
      if (inserted !== undefined) {
         draft.text = text.slice(0, cursor) + inserted + text.slice(cursor);
         draft.cursor += inserted.length;
      }
   }
}
