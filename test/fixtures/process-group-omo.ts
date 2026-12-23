#!/usr/bin/env bun
/** A stand-in for `omo --mode rpc` that answers every request with its own pid and process group. */
import { createInterface } from 'node:readline';

const pgid = Number(Bun.spawnSync(['ps', '-o', 'pgid=', '-p', String(process.pid)]).stdout.toString());

createInterface({ input: process.stdin }).on('line', line => {
   const request = JSON.parse(line) as { id?: string; type: string };
   if (request.id === undefined) return;
   process.stdout.write(`${JSON.stringify({ type: 'response', id: request.id, command: request.type, success: true, data: { pid: process.pid, pgid } })}\n`);
});
