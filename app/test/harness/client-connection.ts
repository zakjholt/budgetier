// Test stand-in for loot-core's #platform/client/connection: the UI talks to
// the real loot-core backend running in the same process (Node, SQLite via
// better-sqlite3), instead of a Web Worker.
import { lib } from '@actual-app/core/server/main';

import { off, on } from './bus';

export async function init() {}

export async function send(name: string, args?: unknown, options?: { catchErrors?: boolean }) {
  if (options?.catchErrors) {
    try {
      return { data: await lib.send(name as never, args as never), error: undefined };
    } catch (error) {
      return { data: undefined, error };
    }
  }
  try {
    return await lib.send(name as never, args as never);
  } catch (error) {
    throw error;
  }
}

export function sendCatch(name: string, args?: unknown) {
  return send(name, args, { catchErrors: true });
}

export function listen(name: string, cb: (args: unknown) => void) {
  return on(name, cb);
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
