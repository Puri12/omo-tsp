import type { RpcEvent } from './rpc.ts';

/** How long after the last assistant message the session stats are read again, so a burst of messages reads once. */
export const STATS_DEBOUNCE_MS = 400;

/** Events after which omo's context, usage and cost changed: each assistant message in a turn, not just its end. */
export function changesStats(event: RpcEvent): boolean {
   if (event.type === 'agent_settled' || event.type === 'compaction_end') return true;
   if (event.type !== 'message_end') return false;
   const message = event.message;
   return typeof message === 'object' && message !== null && 'role' in message && message.role === 'assistant';
}

/** Runs `read` once `delay` ms after the latest `request`; `now` reads at once and drops a waiting read. */
export function debounced(read: () => void, delay = STATS_DEBOUNCE_MS): { request(): void; now(): void; cancel(): void } {
   let timer: ReturnType<typeof setTimeout> | undefined;
   const cancel = (): void => {
      clearTimeout(timer);
      timer = undefined;
   };
   return {
      request() {
         cancel();
         timer = setTimeout(() => {
            timer = undefined;
            read();
         }, delay);
      },
      now() {
         cancel();
         read();
      },
      cancel,
   };
}
