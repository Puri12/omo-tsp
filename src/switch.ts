/**
 * Model and thinking switches drawn before omo confirms them: the composer shows the new value at once, and a switch
 * omo refuses (or a held switch it cancels) puts back what omo actually runs.
 */
import { modelRef, notice, type ModelRef, type Transcript } from './transcript.ts';

export interface SwitchRpc {
   setModel(provider: string, modelId: string): Promise<unknown>;
   setThinkingLevel(level: string): Promise<unknown>;
   getState(): Promise<unknown>;
}

/**
 * Fast mode from `get_state.fastMode`; an omo whose state lacks it is asked through `get_fast_mode` without waiting,
 * so a session loads even when that request never settles. `changed` redraws once the answer arrives.
 */
export function loadFastMode(t: Transcript, state: { fastMode?: unknown }, rpc: { getFastMode(): Promise<unknown> }, changed: () => void): void {
   t.fastMode = typeof state.fastMode === 'boolean' ? state.fastMode : undefined;
   if (t.fastMode !== undefined) return;
   rpc.getFastMode()
      .then(reply => {
         const enabled = (reply as { enabled?: unknown } | undefined)?.enabled;
         if (typeof enabled !== 'boolean') return;
         t.fastMode = enabled;
         changed();
      })
      .catch(() => {});
}

/** Reads omo's model and thinking level back; a failed read leaves the transcript as it is. */
export async function resyncModel(t: Transcript, rpc: SwitchRpc): Promise<void> {
   const state = (await rpc.getState().catch(() => undefined)) as { model?: unknown; thinkingLevel?: unknown; fastMode?: unknown } | undefined;
   if (!state) return;
   t.model = modelRef(state.model) ?? t.model;
   if (typeof state.thinkingLevel === 'string') t.thinking = state.thinkingLevel;
   if (typeof state.fastMode === 'boolean') t.fastMode = state.fastMode;
}

/** Switches the model, then the level picked with it; a refusal restores the previous values and reads omo's back. */
export async function switchModel(t: Transcript, rpc: SwitchRpc, model: ModelRef, level?: string): Promise<void> {
   const before = { model: t.model, thinking: t.thinking };
   t.model = model;
   if (level) t.thinking = level;
   try {
      await rpc.setModel(model.provider, model.id);
      if (level) await rpc.setThinkingLevel(level);
   } catch (error) {
      Object.assign(t, before);
      notice(t, `Switching the model failed: ${(error as Error).message}`, 'error');
      await resyncModel(t, rpc);
   }
}

export async function switchThinking(t: Transcript, rpc: SwitchRpc, level: string): Promise<void> {
   const before = t.thinking;
   t.thinking = level;
   try {
      await rpc.setThinkingLevel(level);
   } catch (error) {
      t.thinking = before;
      notice(t, `Changing the thinking level failed: ${(error as Error).message}`, 'error');
      await resyncModel(t, rpc);
   }
}

const CANCEL_REASON: Readonly<Record<string, string>> = {
   superseded: 'a newer switch replaced it',
   'context-budget': 'the conversation does not fit the new model’s context',
   error: 'it failed',
};

/** `model_change_cancelled`: a held switch ended without applying. */
export function modelChangeCancelled(t: Transcript, event: Record<string, unknown>): void {
   const reason = typeof event.reason === 'string' ? (CANCEL_REASON[event.reason] ?? event.reason) : 'omo cancelled it';
   const detail = typeof event.detail === 'string' && event.detail ? ` (${event.detail})` : '';
   notice(t, `The model switch did not apply: ${reason}${detail}.`, event.reason === 'error' ? 'error' : 'warning');
}
