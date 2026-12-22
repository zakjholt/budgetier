// Answers Actual's sync calls for a budget kept in a Budgetier store, the
// way Actual's own sync server would (sync-server/src/app-sync.ts and
// sync-simple.ts at the pinned Actual). The engine can't tell the
// difference, so it needs no change.
import {
  create,
  fromBinary,
  SyncRequestSchema,
  SyncResponseSchema,
  toBinary,
} from '@actual-app/crdt';

import { RejectedMessageError } from './types';
import type { BudgetRecord, BudgetStore } from './types';

/** The engine's sync calls, by the last part of their address. */
export const SYNC_ENDPOINTS = [
  'sync',
  'user-get-key',
  'user-create-key',
  'reset-user-file',
  'upload-user-file',
  'download-user-file',
  'update-user-filename',
  'list-user-files',
  'get-user-file-info',
  'delete-user-file',
] as const;

export type SyncEndpoint = (typeof SYNC_ENDPOINTS)[number];

export function isSyncEndpoint(name: string): name is SyncEndpoint {
  return (SYNC_ENDPOINTS as readonly string[]).includes(name);
}

/** Actual's sync format; files older than this must be reset. */
const SYNC_FORMAT_VERSION = 2;
// The same id rule as the server (util/paths.ts).
const ID_REGEX = /^[a-zA-Z0-9_-]+$/;

export type LocalRequest = {
  method: string;
  headers: Headers;
  body: Uint8Array;
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const text = (status: number, body: string) =>
  new Response(body, { status, headers: { 'Content-Type': 'text/plain' } });
const OK = () => json(200, { status: 'ok' });

function readJson(body: Uint8Array): Record<string, unknown> {
  if (body.length === 0) return {};
  try {
    const value = JSON.parse(new TextDecoder().decode(body));
    return value && typeof value === 'object' ? value : {};
  } catch {
    return {};
  }
}

function keyIdOf(encryptMeta: string | null): string | null {
  if (!encryptMeta) return null;
  try {
    return (JSON.parse(encryptMeta) as { keyId?: string }).keyId ?? null;
  } catch {
    return null;
  }
}

/** The new id the server would give a sync group. */
export function newGroupId(): string {
  return crypto.randomUUID();
}

async function findFile(store: BudgetStore, fileId: unknown) {
  if (typeof fileId !== 'string' || !ID_REGEX.test(fileId)) {
    return { error: text(400, 'invalid fileId') } as const;
  }
  const record = await store.get(fileId);
  return { record } as const;
}

function info(record: BudgetRecord) {
  return {
    deleted: record.deleted ? 1 : 0,
    fileId: record.fileId,
    groupId: record.groupId,
    name: record.name,
  };
}

/** Lists the store's budgets the way list-user-files does. */
export async function listFiles(store: BudgetStore) {
  const records = await store.list();
  return records.map(record => ({
    ...info(record),
    encryptKeyId: record.encryptKeyId,
    owner: null,
    usersWithAccess: [],
  }));
}

export async function handleSyncCall(
  store: BudgetStore,
  endpoint: SyncEndpoint,
  request: LocalRequest,
): Promise<Response> {
  switch (endpoint) {
    case 'sync':
      return sync(store, request);

    case 'list-user-files':
      return json(200, { status: 'ok', data: await listFiles(store) });

    case 'get-user-file-info': {
      const found = await findFile(store, request.headers.get('x-actual-file-id'));
      if (found.error) return found.error;
      if (!found.record) return json(400, { status: 'error', reason: 'file-not-found' });
      const { record } = found;
      return json(200, {
        status: 'ok',
        data: {
          ...info(record),
          encryptMeta: record.encryptMeta ? JSON.parse(record.encryptMeta) : null,
          usersWithAccess: [],
        },
      });
    }

    case 'download-user-file': {
      const found = await findFile(store, request.headers.get('x-actual-file-id'));
      if (found.error) return found.error;
      if (!found.record) return text(400, 'User or file not found');
      const data = await store.readSnapshot(found.record.fileId);
      if (!data) return text(400, 'User or file not found');
      return new Response(data as BodyInit, {
        status: 200,
        headers: {
          'Content-Type': 'application/octet-stream',
          'Content-Disposition': `attachment;filename=${found.record.fileId}`,
        },
      });
    }

    case 'upload-user-file':
      return upload(store, request);

    case 'user-get-key': {
      const found = await findFile(store, readJson(request.body).fileId);
      if (found.error) return found.error;
      if (!found.record) return text(400, 'file-not-found');
      const { record } = found;
      return json(200, {
        status: 'ok',
        data: { id: record.encryptKeyId, salt: record.encryptSalt, test: record.encryptTest },
      });
    }

    case 'user-create-key': {
      const body = readJson(request.body);
      const found = await findFile(store, body.fileId);
      if (found.error) return found.error;
      if (!found.record) return text(400, 'file-not-found');
      await store.put({
        ...found.record,
        encryptSalt: (body.keySalt as string | undefined) ?? null,
        encryptKeyId: (body.keyId as string | undefined) ?? null,
        encryptTest: (body.testContent as string | undefined) ?? null,
      });
      return OK();
    }

    case 'reset-user-file': {
      const found = await findFile(store, readJson(request.body).fileId);
      if (found.error) return found.error;
      if (!found.record) return text(400, 'User or file not found');
      // The old group's change files stay until a tidy-up; nothing reads
      // them once the budget has a new group.
      await store.put({ ...found.record, groupId: null });
      return OK();
    }

    case 'update-user-filename': {
      const body = readJson(request.body);
      const found = await findFile(store, body.fileId);
      if (found.error) return found.error;
      if (!found.record) return text(400, 'file-not-found');
      await store.put({ ...found.record, name: String(body.name ?? found.record.name) });
      return OK();
    }

    case 'delete-user-file': {
      const body = readJson(request.body);
      if (!body.fileId) {
        return json(422, { details: 'fileId-required', reason: 'unprocessable-entity', status: 'error' });
      }
      const found = await findFile(store, body.fileId);
      if (found.error) return found.error;
      if (!found.record) return text(400, 'file-not-found');
      await store.put({ ...found.record, deleted: true });
      return OK();
    }
  }
}

async function upload(store: BudgetStore, request: LocalRequest): Promise<Response> {
  const nameHeader = request.headers.get('x-actual-name');
  if (nameHeader == null) return text(400, 'single x-actual-name is required');
  const name = decodeURIComponent(nameHeader);
  const fileId = request.headers.get('x-actual-file-id');
  if (!fileId) return text(400, 'fileId is required');
  if (!ID_REGEX.test(fileId)) return text(400, 'invalid fileId');

  const groupHeader = request.headers.get('x-actual-group-id');
  if (groupHeader != null && !ID_REGEX.test(groupHeader)) return text(400, 'invalid groupId');
  const encryptMeta = request.headers.get('x-actual-encrypt-meta');
  const format = request.headers.get('x-actual-format');
  const syncVersion = format == null ? null : Number(format);
  const keyId = keyIdOf(encryptMeta);

  const current = await store.get(fileId);

  if (current) {
    // The same checks as the server's validateUploadedFile.
    if ((groupHeader ?? null) !== current.groupId) return text(400, 'file-has-reset');
    if (keyId !== current.encryptKeyId) return text(400, 'file-has-new-key');
  }

  await store.writeSnapshot(fileId, request.body);

  if (!current) {
    const groupId = newGroupId();
    await store.put({
      fileId,
      name,
      groupId,
      syncVersion,
      encryptMeta,
      encryptKeyId: null,
      encryptSalt: null,
      encryptTest: null,
      deleted: false,
    });
    return json(200, { status: 'ok', groupId });
  }

  // A reset leaves no group: this upload starts a new one.
  const groupId = current.groupId ?? newGroupId();
  await store.put({ ...current, groupId, syncVersion, encryptMeta, name });
  return json(200, { status: 'ok', groupId });
}

async function sync(store: BudgetStore, request: LocalRequest): Promise<Response> {
  let requestPb;
  try {
    requestPb = fromBinary(SyncRequestSchema, request.body);
  } catch {
    return json(500, { status: 'error', reason: 'internal-error' });
  }

  const fileId = requestPb.fileId || null;
  const groupId = requestPb.groupId || null;
  const keyId = requestPb.keyId || null;
  const since = requestPb.since || null;

  if (!since) {
    return json(422, { details: 'since-required', reason: 'unprocessable-entity', status: 'error' });
  }
  if (!fileId) return text(400, 'file-not-found');

  const found = await findFile(store, fileId);
  if (found.error) return found.error;
  const current = found.record;
  if (!current) return text(400, 'file-not-found');

  // The same checks as the server's validateSyncedFile.
  if (current.syncVersion == null || current.syncVersion < SYNC_FORMAT_VERSION) {
    return text(400, 'file-old-version');
  }
  if (current.groupId == null) return text(400, 'file-needs-upload');
  if (keyIdOf(current.encryptMeta) !== current.encryptKeyId) return text(400, 'file-key-mismatch');
  if (groupId !== current.groupId) return text(400, 'file-has-reset');
  if (keyId !== current.encryptKeyId) return text(400, 'file-has-new-key');

  let result;
  try {
    result = await store.exchange(current.fileId, current.groupId, since, requestPb.messages);
  } catch (error) {
    if (error instanceof RejectedMessageError) return text(400, error.reason);
    throw error;
  }

  const responsePb = create(SyncResponseSchema, {
    merkle: JSON.stringify(result.merkle),
    messages: result.incoming,
  });
  return new Response(toBinary(SyncResponseSchema, responsePb) as BodyInit, {
    status: 200,
    headers: { 'Content-Type': 'application/actual-sync', 'X-ACTUAL-SYNC-METHOD': 'simple' },
  });
}
