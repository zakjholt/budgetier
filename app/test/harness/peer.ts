// Runs desktop-peer.cjs: a second device with desktop Actual's engine.
import { execFile } from 'node:child_process';
import * as path from 'node:path';
import { promisify } from 'node:util';

import * as monthUtils from '@actual-app/core/shared/months';

import { SERVER_PASSWORD, SERVER_URL } from './backend';

const run = promisify(execFile);

export type Peer = {
  accounts: Array<{ name: string; balance: number }>;
  toBudget: number;
  totalBudgeted: number;
  categories: Array<{ name: string; budgeted: number; spent: number; balance: number }>;
  receiptNotes: Array<{ id: string; note: string }>;
};

export async function desktop(
  syncId: string,
  options: { write?: object; e2ePassword?: string; month?: string; serverURL?: string } = {},
): Promise<Peer> {
  const script = path.join(__dirname, 'desktop-peer.cjs');
  const month = options.month ?? monthUtils.currentMonth();
  try {
    const { stdout } = await run(
      process.execPath,
      [script, JSON.stringify({ serverURL: SERVER_URL, password: SERVER_PASSWORD, syncId, month, ...options })],
      { timeout: 120000, maxBuffer: 1 << 24 },
    );
    const line = stdout.split('\n').find(l => l.startsWith('PEER_RESULT '));
    if (!line) throw new Error('desktop peer printed no result:\n' + stdout.slice(-2000));
    return JSON.parse(line.slice('PEER_RESULT '.length));
  } catch (error) {
    const e = error as { stderr?: string; message: string };
    throw new Error(`desktop peer failed: ${e.stderr?.trim().split('\n')[0] ?? e.message}`);
  }
}
