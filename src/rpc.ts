import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';

export type RpcEvent = { readonly type: string } & Record<string, unknown>;

type RpcResponse = {
   readonly type: 'response';
   readonly id?: string;
   readonly command: string;
   readonly success: boolean;
   readonly data?: unknown;
   readonly error?: string;
};

export type UiResponse =
   | { readonly id: string; readonly value: string }
   | { readonly id: string; readonly confirmed: boolean }
   | { readonly id: string; readonly cancelled: true };

const STDERR_TAIL = 20;

/** `omo --mode rpc` as a child: JSONL commands in, responses and events out. */
export class OmoRpc {
   readonly #child: ChildProcessWithoutNullStreams;
   readonly #pending = new Map<string, (response: RpcResponse) => void>();
   readonly #stderr: string[] = [];
   #onEvent: (event: RpcEvent) => void = () => {};
   #exited: Error | undefined;
   #onExit: (error: Error) => void = () => {};

   private constructor(child: ChildProcessWithoutNullStreams) {
      this.#child = child;
      createInterface({ input: child.stdout }).on('line', line => this.#line(line));
      createInterface({ input: child.stderr }).on('line', line => {
         this.#stderr.push(line);
         if (this.#stderr.length > STDERR_TAIL) this.#stderr.shift();
      });
      child.on('exit', (code, signal) =>
         this.#finish(new Error(`omo exited (code ${code ?? 'none'}, signal ${signal ?? 'none'})`))
      );
      child.on('error', error => this.#finish(error));
      child.stdin.on('error', error => this.#finish(error));
   }

   static async start(command: string, args: readonly string[], cwd: string): Promise<OmoRpc> {
      const child = spawn(command, ['--mode', 'rpc', ...args], { cwd, stdio: 'pipe', env: process.env });
      await new Promise<void>((resolve, reject) => {
         child.once('spawn', resolve);
         child.once('error', reject);
      });
      return new OmoRpc(child);
   }

   set onEvent(handler: (event: RpcEvent) => void) {
      this.#onEvent = handler;
   }

   set onExit(handler: (error: Error) => void) {
      this.#onExit = handler;
      if (this.#exited) handler(this.#exited);
   }

   get stderrTail(): readonly string[] {
      return this.#stderr;
   }

   /**
    * Sends a prompt. While a turn runs, `steer` delivers it into that turn after its current tool calls and
    * `followUp` holds it until the agent has finished all its work.
    */
   prompt(
      message: string,
      delivery: 'now' | 'steer' | 'followUp',
      images: readonly { type: 'image'; data: string; mimeType: string }[] = []
   ): Promise<unknown> {
      return this.#request({
         type: 'prompt',
         message,
         ...(images.length ? { images } : {}),
         ...(delivery === 'now' ? {} : { streamingBehavior: delivery }),
      });
   }

   /** Runs a shell command for the person (`!command`); `hidden` (`!!`) keeps its output from the model. */
   bash(command: string, hidden: boolean): Promise<unknown> {
      return this.#request({ type: 'bash', command, ...(hidden ? { excludeFromContext: true } : {}) });
   }

   abortBash(): Promise<unknown> {
      return this.#request({ type: 'abort_bash' });
   }

   /** Replaces a queued input's text in place; `{ status }` is `edited`, `already_delivered` or `not_found`. */
   editQueued(queuedId: string, text: string): Promise<unknown> {
      return this.#request({ type: 'edit_queued_message', queuedId, text });
   }

   dequeue(queuedId: string): Promise<unknown> {
      return this.#request({ type: 'dequeue_message', queuedId });
   }

   /** Removes every queued steer and follow-up and returns their texts, steers first. */
   async clearQueue(): Promise<string[]> {
      const data = (await this.#request({ type: 'clear_queue' })) as { steering?: unknown; followUp?: unknown } | null;
      const texts = (list: unknown): string[] => (Array.isArray(list) ? list.filter((t): t is string => typeof t === 'string') : []);
      return [...texts(data?.steering), ...texts(data?.followUp)];
   }

   abort(): Promise<unknown> {
      return this.#request({ type: 'abort' });
   }

   getState(): Promise<unknown> {
      return this.#request({ type: 'get_state' });
   }

   getMessages(): Promise<unknown> {
      return this.#request({ type: 'get_messages' });
   }

   getAvailableModels(): Promise<unknown> {
      return this.#request({ type: 'get_available_models' });
   }

   setModel(provider: string, modelId: string): Promise<unknown> {
      return this.#request({ type: 'set_model', provider, modelId });
   }

   async getThinkingLevels(): Promise<string[]> {
      const levels = ((await this.#request({ type: 'get_available_thinking_levels' })) as { levels?: unknown } | null)?.levels;
      return Array.isArray(levels) ? levels.filter((level): level is string => typeof level === 'string') : [];
   }

   setThinkingLevel(level: string): Promise<unknown> {
      return this.#request({ type: 'set_thinking_level', level });
   }

   /** The next model (`{ model, thinkingLevel }`), or null when only one is available. */
   cycleModel(): Promise<unknown> {
      return this.#request({ type: 'cycle_model' });
   }

   /** The next thinking level (`{ level }`), or null when the model does not think. */
   cycleThinkingLevel(): Promise<unknown> {
      return this.#request({ type: 'cycle_thinking_level' });
   }

   switchSession(sessionPath: string): Promise<unknown> {
      return this.#request({ type: 'switch_session', sessionPath });
   }

   compact(customInstructions?: string): Promise<unknown> {
      return this.#request({ type: 'compact', ...(customInstructions ? { customInstructions } : {}) });
   }

   setSessionName(name: string): Promise<unknown> {
      return this.#request({ type: 'set_session_name', name });
   }

   getLastAssistantText(): Promise<unknown> {
      return this.#request({ type: 'get_last_assistant_text' });
   }

   exportHtml(outputPath?: string): Promise<unknown> {
      return this.#request({ type: 'export_html', ...(outputPath ? { outputPath } : {}) });
   }

   getForkMessages(): Promise<unknown> {
      return this.#request({ type: 'get_fork_messages' });
   }

   fork(entryId: string): Promise<unknown> {
      return this.#request({ type: 'fork', entryId });
   }

   clone(): Promise<unknown> {
      return this.#request({ type: 'clone' });
   }

   getTree(): Promise<unknown> {
      return this.#request({ type: 'get_tree' });
   }

   navigateTree(entryId: string): Promise<unknown> {
      return this.#request({ type: 'navigate_tree', entryId });
   }

   getProjectTrust(): Promise<unknown> {
      return this.#request({ type: 'get_project_trust' });
   }

   setProjectTrust(choice: string): Promise<unknown> {
      return this.#request({ type: 'set_project_trust', choice });
   }

   newSession(): Promise<unknown> {
      return this.#request({ type: 'new_session' });
   }

   getSessionStats(): Promise<unknown> {
      return this.#request({ type: 'get_session_stats' });
   }

   getCommands(): Promise<unknown> {
      return this.#request({ type: 'get_commands' });
   }

   respondUi(response: UiResponse): void {
      this.#write({ type: 'extension_ui_response', ...response });
   }

   dispose(): void {
      this.#finish(new Error('omo stopped'));
      this.#child.kill('SIGTERM');
   }

   #line(line: string): void {
      if (!line.trim()) return;
      let record: unknown;
      try {
         record = JSON.parse(line);
      } catch {
         // omo can print a human-readable prelude before its JSONL starts.
         return;
      }
      if (typeof record !== 'object' || record === null || !('type' in record)) return;
      if (record.type === 'response') {
         const response = record as RpcResponse;
         if (response.id !== undefined) this.#pending.get(response.id)?.(response);
         return;
      }
      this.#onEvent(record as RpcEvent);
   }

   #request(command: Record<string, unknown>): Promise<unknown> {
      if (this.#exited) return Promise.reject(this.#exited);
      const id = crypto.randomUUID();
      return new Promise((resolve, reject) => {
         this.#pending.set(id, response => {
            this.#pending.delete(id);
            if (response.success) resolve(response.data);
            else reject(new Error(response.error ?? `omo ${response.command} failed`));
         });
         this.#write({ ...command, id });
      });
   }

   #write(record: Record<string, unknown>): void {
      if (this.#exited) return;
      this.#child.stdin.write(`${JSON.stringify(record)}\n`);
   }

   #finish(error: Error): void {
      if (this.#exited) return;
      this.#exited = error;
      for (const settle of this.#pending.values())
         settle({ type: 'response', command: 'exit', success: false, error: error.message });
      this.#pending.clear();
      this.#onExit(error);
   }
}
