/**
 * omo's structured `question` request (one or more questions, each with choices, several picks or a typed answer)
 * as the state of Tern's `questions` node, and the `answers` omo takes back.
 */
import type { Key } from '@stencil-hq/tern';
import type { Editable } from './draft.ts';

export interface Question {
   id: string;
   header: string;
   question: string;
   options: { label: string; description?: string }[];
   multiSelect: boolean;
}

export interface QuestionDialog {
   id: string;
   method: 'question';
   title: string;
   questions: Question[];
   /** The question showing, from 0. */
   step: number;
   /** The picked labels by question id. */
   selected: Record<string, string[]>;
   /** Typed answers by question id, for the questions not showing. */
   texts: Record<string, string>;
   /** The showing question's typed answer, edited in its Other field. */
   text: string;
   cursor: number;
   /** `comment` once the questions are answered: an optional free-text note goes with the answers. */
   stage: 'questions' | 'comment';
   comment: Editable;
   /** Digits just pressed as picks, and the picks before them: text typed right after takes them back as its start. */
   digits?: { text: string; before: string[] };
}

export type QuestionAnswers = Record<string, { selected: string[]; text?: string }>;

const record = (value: unknown): Record<string, unknown> =>
   typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
const str = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined);

/** The questions a request carries; ones without an id are dropped, as Tern drops them. */
export function parseQuestions(raw: unknown): Question[] {
   if (!Array.isArray(raw)) return [];
   return raw.map(record).flatMap(q => {
      const id = str(q.id);
      if (!id) return [];
      const options = (Array.isArray(q.options) ? q.options : []).map(record).flatMap(o => {
         const label = str(o.label);
         return label ? [{ label, ...(str(o.description) ? { description: str(o.description) } : {}) }] : [];
      });
      return [{ id, header: str(q.header) ?? '', question: str(q.question) ?? str(q.header) ?? '', options, multiSelect: q.multiSelect === true }];
   });
}

export function questionDialog(id: string, title: string, questions: Question[]): QuestionDialog {
   return { id, method: 'question', title, questions, step: 0, selected: {}, texts: {}, text: '', cursor: 0, stage: 'questions', comment: { text: '', cursor: 0 } };
}

/** After the last question: the comment field, empty, before the answers are sent. */
export function openComment(dialog: QuestionDialog): void {
   dialog.digits = undefined;
   dialog.stage = 'comment';
   dialog.comment = { text: '', cursor: 0 };
}

/** The reply omo takes: the answers, and the comment when one was written (omo settles it as `comment-submitted`). */
export function questionResponse(dialog: QuestionDialog): { id: string; answers: QuestionAnswers; comment?: string } {
   const comment = dialog.comment.text.trim();
   return { id: dialog.id, answers: questionAnswers(dialog), ...(comment ? { comment } : {}) };
}

export const currentQuestion = (dialog: QuestionDialog): Question | undefined => dialog.questions[dialog.step];

/** Moves to question `step`, keeping the typed answer of the one it leaves. */
export function setQuestionStep(dialog: QuestionDialog, step: number): void {
   const next = Math.max(0, Math.min(dialog.questions.length - 1, step));
   if (next === dialog.step) return;
   dialog.digits = undefined;
   const leaving = currentQuestion(dialog);
   if (leaving) dialog.texts[leaving.id] = dialog.text;
   dialog.step = next;
   dialog.text = dialog.texts[currentQuestion(dialog)?.id ?? ''] ?? '';
   dialog.cursor = dialog.text.length;
}

/** Picks a choice of the showing question: a single pick replaces, a multi pick flips. */
export function pickChoice(dialog: QuestionDialog, index: number): void {
   const question = currentQuestion(dialog);
   const label = question?.options[index]?.label;
   if (!question || label === undefined) return;
   const picked = dialog.selected[question.id] ?? [];
   dialog.selected[question.id] = question.multiSelect
      ? picked.includes(label)
         ? picked.filter(l => l !== label)
         : [...picked, label]
      : [label];
}

/**
 * A digit pressed before any text picks its choice at once; false when the key is not such a pick. The digit is
 * remembered until another key, so `2` picks and `2nd one, please` is an answer in words.
 */
export function pickDigit(dialog: QuestionDialog, key: Key): boolean {
   const question = currentQuestion(dialog);
   if (!question || dialog.text || key.ctrl || key.alt || key.meta || key.name === 'paste' || !/^[1-9]$/.test(key.text ?? '')) return false;
   const index = Number(key.text) - 1;
   if (index >= question.options.length) return false;
   const digits = dialog.digits ?? { text: '', before: dialog.selected[question.id] ?? [] };
   pickChoice(dialog, index);
   dialog.digits = { ...digits, text: digits.text + key.text };
   return true;
}

/** Text follows the digits just pressed: they start the typed answer, and their picks are undone. Returns their length. */
export function digitsToText(dialog: QuestionDialog): number {
   const question = currentQuestion(dialog);
   const digits = dialog.digits;
   dialog.digits = undefined;
   if (!question || !digits) return 0;
   dialog.selected[question.id] = digits.before;
   dialog.text = digits.text;
   dialog.cursor = digits.text.length;
   return digits.text.length;
}

/** Takes the picks Tern reports for a question (`change` value: a label or, for `multi`, labels). */
export function setPicked(dialog: QuestionDialog, questionId: string, value: unknown): void {
   const question = dialog.questions.find(q => q.id === questionId);
   if (!question) return;
   dialog.digits = undefined;
   const values = (Array.isArray(value) ? value : [value]).filter((v): v is string => typeof v === 'string');
   const labels = values.filter(v => question.options.some(o => o.label === v));
   dialog.selected[question.id] = question.multiSelect ? labels : labels.slice(-1);
}

/** Every answered question: its picks and, when typed, its text. Unanswered ones are left out, as omo allows. */
export function questionAnswers(dialog: QuestionDialog): QuestionAnswers {
   const texts = { ...dialog.texts, ...(currentQuestion(dialog) ? { [currentQuestion(dialog)?.id ?? '']: dialog.text } : {}) };
   const answers: QuestionAnswers = {};
   for (const question of dialog.questions) {
      const selected = dialog.selected[question.id] ?? [];
      const text = texts[question.id]?.trim();
      if (selected.length || text) answers[question.id] = { selected, ...(text ? { text } : {}) };
   }
   return answers;
}

/** The answers as Tern's `questions` shows them: labels, or the typed text of a question with no pick. */
export function shownAnswers(dialog: QuestionDialog): Record<string, string | string[]> {
   const answers = questionAnswers(dialog);
   return Object.fromEntries(
      dialog.questions.flatMap(q => {
         const answer = answers[q.id];
         if (!answer) return [];
         const shown = q.multiSelect ? (answer.selected.length ? answer.selected : (answer.text ?? [])) : (answer.selected[0] ?? answer.text ?? '');
         return [[q.id, shown]];
      })
   );
}
