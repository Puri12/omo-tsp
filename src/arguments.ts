import { join } from 'node:path';
import type { PickItem } from './picker.ts';

const HOST = join(import.meta.dir, 'completion-host.ts');
const HOST_TIMEOUT_MS = 5000;

export interface ExtensionCommand {
   name: string;
   description?: string;
   path: string;
}

/**
 * The installed extension that owns `name`, from omo's `get_commands`. omo's own commands (`system` scope or a
 * `<builtin:…>` path) are left out: omo draws their bare form itself and they offer no argument lists.
 */
export function extensionCommand(commands: unknown, name: string): ExtensionCommand | undefined {
   const list = (commands as { commands?: unknown } | null)?.commands;
   if (!Array.isArray(list)) return undefined;
   for (const raw of list) {
      const command = raw as { name?: unknown; description?: unknown; source?: unknown; sourceInfo?: { path?: unknown; scope?: unknown } };
      const path = command.sourceInfo?.path;
      if (command.name !== name || command.source !== 'extension' || typeof path !== 'string') continue;
      if (path.startsWith('<') || command.sourceInfo?.scope === 'system') return undefined;
      return { name, path, description: typeof command.description === 'string' ? command.description : undefined };
   }
   return undefined;
}

export async function argumentChoices(command: ExtensionCommand): Promise<PickItem[]> {
   // As an omo plugin, `process.execPath` is omo's binary, which is a Bun only with `BUN_BE_BUN`.
   const host = Bun.spawn([process.execPath, HOST, command.path, command.name, ''], { env: { ...process.env, BUN_BE_BUN: '1' }, stdout: 'pipe', stderr: 'ignore', timeout: HOST_TIMEOUT_MS });
   const output = await new Response(host.stdout).text();
   let items: unknown;
   try {
      items = (JSON.parse(output) as { items?: unknown }).items;
   } catch {
      return [];
   }
   if (!Array.isArray(items)) return [];
   return items.map(raw => {
      const item = raw as { value: string; label?: string; description?: string };
      return { id: item.value, label: item.label ?? item.value, detail: item.description };
   });
}
