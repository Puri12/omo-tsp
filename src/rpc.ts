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
   | { readonly id: string; readonly cancelled: true }
   | { readonly id: string; readonly answers: Record<string, { selected: string[]; text?: string }>; readonly comment?: string };

const STDERR_TAIL = 20;
/** How long an omo that never answers `get_protocol_info` is waited for before it counts as advertising nothing. */
const PROTOCOL_INFO_MS = 3000;

/**
 * What omo-tsp can draw beyond the base protocol: `grant_select` (MCP skill-env selects, which it draws as any
 * select), `question` (structured questions, drawn with Tern's `questions`), and `extension_events` plus
 * `background_set` (job widgets and the live background set, drawn as job lines and tray cards).
 */
export const CLIENT_CAPABILITIES = ['grant_select', 'question', 'extension_events', 'background_set'];

/** omo's client capability variables (the upstream name and omo's rebranded one); either is read. */
const CAPABILITY_VARS = ['SENPI_RPC_CLIENT_CAPABILITIES', 'OMO_RPC_CLIENT_CAPABILITIES'];

/** A comma-separated capability list with `wanted` added, keeping what was already there. */
export function mergeCapabilities(existing: string | undefined, wanted: readonly string[]): string {
   const names = (existing ?? '').split(',').map(name => name.trim()).filter(Boolean);
   for (const name of wanted) if (!names.includes(name)) names.push(name);
   return names.join(',');
}

/** The child's environment: the parent's, with omo-tsp's client capabilities advertised. */
export function childEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
   const next = { ...env };
   for (const name of CAPABILITY_VARS) next[name] = mergeCapabilities(env[name], CLIENT_CAPABILITIES);
   return next;
}

/**
 * The `set_client_info` record sent once at start. Declaring `interactive_user` makes omo attribute this connection's
 * `prompt`/`steer`/`follow_up` to `"user"`, so input hooks (omo.js's `ulw`, `team`, `hyperplan` keywords) run as in
 * omo's TUI. Its `capabilities` replace the connection's list, so they repeat everything `childEnv` advertised.
 */
export function clientInfo(env: NodeJS.ProcessEnv, width: number): { type: 'set_client_info'; width: number; capabilities: string[] } {
   const inherited = CAPABILITY_VARS.flatMap(name => (env[name] ?? '').split(',')).map(name => name.trim()).filter(Boolean);
   const capabilities = mergeCapabilities(undefined, [...inherited, ...CLIENT_CAPABILITIES, 'interactive_user']).split(',');
   return { type: 'set_client_info', width, capabilities };
}

/** `omo --mode rpc` as a child: JSONL commands in, responses and events out. */
export class OmoRpc {
   readonly #child: ChildProcessWithoutNullStreams;
   readonly #pending = new Map<string, (response: RpcResponse) => void>();
   readonly #stderr: string[] = [];
   #onEvent: (event: RpcEvent) => void = () => {};
   #exited: Error | undefined;
   #onExit: (error: Error) => void = () => {};
   #capabilities: Promise<string[]> | undefined;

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
      const child = spawn(command, ['--mode', 'rpc', ...args], {
         cwd,
         stdio: 'pipe',
         env: childEnv(process.env),
         // Its own session, so nothing omo runs can take the terminal: an interactive shell (`zsh -ic`) under omo
         // would leave omo-tsp in the background, where its next key read stops it (SIGTTIN). Windows has no such
         // job control, and there `detached` opens a console window.
         detached: process.platform !== 'win32',
      });
      await new Promise<void>((resolve, reject) => {
         child.once('spawn', resolve);
         child.once('error', reject);
      });
      const rpc = new OmoRpc(child);
      rpc.#write(clientInfo(process.env, process.stdout.columns ?? 120));
      return rpc;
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

   /**
    * Runs a shell command for the person (`!command`); `hidden` (`!!`) keeps its output from the model. omo echoes
    * `id` on every `bash_execution_update` of the command.
    */
   bash(command: string, hidden: boolean, id?: string): Promise<unknown> {
      return this.#request({ type: 'bash', command, ...(hidden ? { excludeFromContext: true } : {}) }, id);
   }

   /**
    * The capabilities omo advertises (`get_protocol_info`), read once; none from an omo that refuses the command or
    * does not answer it within `PROTOCOL_INFO_MS`.
    */
   capabilities(): Promise<string[]> {
      if (this.#capabilities) return this.#capabilities;
      const timeout = Promise.withResolvers<string[]>();
      setTimeout(() => timeout.resolve([]), PROTOCOL_INFO_MS).unref();
      this.#capabilities = Promise.race([
         this.#request({ type: 'get_protocol_info' }).then(
            data => {
               const list = (data as { capabilities?: unknown } | null)?.capabilities;
               return Array.isArray(list) ? list.filter((name): name is string => typeof name === 'string') : [];
            },
            () => []
         ),
         timeout.promise,
      ]);
      return this.#capabilities;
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

   /** Cancels a subagent task through omo's `/task-kill` command, which runs at once even while a turn streams. */
   killTask(taskId: string, working: boolean): Promise<unknown> {
      return this.prompt(`/task-kill ${taskId}`, working ? 'steer' : 'now');
   }

   /** Stops one detached eval cell (`eval_cells.stop`). */
   stopEvalCell(cellId: string): Promise<unknown> {
      return this.#request({ type: 'eval_cells.stop', cellId });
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

   /**
    * Switches this session's model. Without `scope` omo also makes it the device's default model, so the scope is
    * sent wherever omo honours it (`session_model_scope`); an older omo ignores the field and moves the default.
    */
   async setModel(provider: string, modelId: string): Promise<unknown> {
      const scoped = (await this.capabilities()).includes('session_model_scope');
      return this.#request({ type: 'set_model', provider, modelId, ...(scoped ? { scope: 'session' } : {}) });
   }

   async getThinkingLevels(): Promise<string[]> {
      const levels = ((await this.#request({ type: 'get_available_thinking_levels' })) as { levels?: unknown } | null)?.levels;
      return Array.isArray(levels) ? levels.filter((level): level is string => typeof level === 'string') : [];
   }

   /** Fast mode (`{ enabled, serviceTier }`): requests at the priority service tier. */
   getFastMode(): Promise<unknown> {
      return this.#request({ type: 'get_fast_mode' });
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

   #request(command: Record<string, unknown>, id: string = crypto.randomUUID()): Promise<unknown> {
      if (this.#exited) return Promise.reject(this.#exited);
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
