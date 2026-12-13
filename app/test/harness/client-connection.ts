// Test stand-in for loot-core's #platform/client/connection: the UI talks to
// the real loot-core backend running in the same process (Node, SQLite via
// better-sqlite3), instead of a Web Worker.
import { lib } from '@actual-app/core/server/main';

import { off, on } from './bus';

export async function init() {}

// A Web Worker copies every message. Do the same here, so the UI and the
// backend never share (and freeze) each other's objects.
function copy<T>(value: T): T {
  return value === undefined ? value : structuredClone(value);
}

export async function send(name: string, args?: unknown, options?: { catchErrors?: boolean }) {
  (globalThis as { __sendLog?: unknown[] }).__sendLog?.push([name, args]);
  if (options?.catchErrors) {
    try {
      return { data: copy(await lib.send(name as never, copy(args) as never)), error: undefined };
    } catch (error) {
      return { data: undefined, error };
    }
  }
  return copy(await lib.send(name as never, copy(args) as never));
}

export function sendCatch(name: string, args?: unknown) {
  return send(name, args, { catchErrors: true });
}

export function listen(name: string, cb: (args: unknown) => void) {
  return on(name, args => cb(copy(args)));
}

export function unlisten(name: string) {
  off(name);
}

export function isOwnRequest() {
  return false;
}
export async function initServer() {}
export async function serverPush() {}
export async function clearServer() {}
