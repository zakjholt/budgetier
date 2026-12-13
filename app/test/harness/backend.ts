// Starts Actual's real backend in-process for tests, pointed at a local
// Actual sync server.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { init, lib } from '@actual-app/core/server/main';

export const SERVER_URL = process.env.ACTUAL_TEST_SERVER ?? 'http://localhost:5006';
export const SERVER_PASSWORD = process.env.ACTUAL_TEST_PASSWORD ?? 'test-password';

let started = false;

export async function startBackend() {
  if (started) return lib;
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'signal-test-'));
  process.env.ACTUAL_DATA_DIR = dataDir;
  process.env.ACTUAL_DOCUMENT_DIR = dataDir;
  await init({ dataDir, serverURL: SERVER_URL, password: SERVER_PASSWORD } as never);
  started = true;
  return lib;
}

export { lib };
