import { expect, test } from 'bun:test';
import { join } from 'node:path';
import { OmoRpc } from '../src/rpc.ts';

test.skipIf(process.platform === 'win32')('omo runs outside the process group that owns the terminal', async () => {
   const rpc = await OmoRpc.start(join(import.meta.dir, 'fixtures/process-group-omo.ts'), [], process.cwd());
   try {
      const { pid, pgid } = (await rpc.getState()) as { pid: number; pgid: number };
      expect(pgid).toBe(pid);
   } finally {
      rpc.dispose();
   }
});
