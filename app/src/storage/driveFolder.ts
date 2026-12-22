// A folder in the person's Google Drive, through Drive's own API: a
// "Budgetier" folder at the top of My Drive. Android can't pick Google
// Drive as a folder the way iPhone picks iCloud Drive, so the app talks to
// Drive itself, with Google sign-in (googleAuth.ts) and the drive.file
// scope: the app sees only the files it made, never the rest of their Drive.
//
// Drive keys files by id, not by path, and lets two files or folders share
// a name. Two phones that make the same folder at the same moment can end
// up with two of them, so every folder of a name is read as one, and
// writes go to the oldest. A file of a name that shows up twice is read
// from the one written last. Each upload replaces a file's contents whole,
// so a reader never sees half of one.
import type { Folder, FolderEntry } from './folder';
import { isHidden } from './folder';

/** A Drive access token; `fresh` asks for a new one after Drive refused the last. */
export type DriveToken = (opts?: { fresh?: boolean }) => Promise<string>;

/** Thrown when Drive needs the person to sign in to Google again. */
export class DriveSignInNeeded extends Error {
  constructor() {
    super('Sign in to Google Drive again.');
    this.name = 'DriveSignInNeeded';
  }
}

const FOLDER_TYPE = 'application/vnd.google-apps.folder';
const FIELDS = 'nextPageToken,files(id,name,mimeType,size,createdTime,modifiedTime)';

type DriveFile = { id: string; name: string; mimeType: string; size?: string; createdTime?: string; modifiedTime?: string };

const byCreated = (a: DriveFile, b: DriveFile) => (a.createdTime ?? '').localeCompare(b.createdTime ?? '') || a.id.localeCompare(b.id);
const newest = (files: DriveFile[]) =>
  files.reduce<DriveFile | null>((best, f) => (!best || (f.modifiedTime ?? '') > (best.modifiedTime ?? '') ? f : best), null);
const quote = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
const split = (path: string) => path.split('/').filter(Boolean);
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

export class DriveFolder implements Folder {
  private readonly api: string;
  private readonly fetchFn: typeof fetch;
  private readonly rootName: string;
  private readonly retryDelay: number;
  /**
   * Folder path ("" is the Budgetier folder) to the ids of every folder of
   * that name, oldest first. Kept for a short while only, so a folder that
   * another phone made at the same moment is soon read too.
   */
  private readonly dirs = new Map<string, { at: number; ids: Promise<string[]> }>();
  /** Look-ups under way, so two writes on this phone don't both make a folder. */
  private readonly pending = new Map<string, { create: boolean; ids: Promise<string[]> }>();
  private readonly dirTtl: number;
  private readonly now: () => number;

  constructor(
    private readonly token: DriveToken,
    opts: { fetch?: typeof fetch; api?: string; rootName?: string; retryDelay?: number; dirTtl?: number; now?: () => number } = {},
  ) {
    this.dirTtl = opts.dirTtl ?? 60_000;
    this.now = opts.now ?? Date.now;
    this.api = opts.api ?? 'https://www.googleapis.com';
    this.fetchFn = opts.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.rootName = opts.rootName ?? 'Budgetier';
    this.retryDelay = opts.retryDelay ?? 500;
  }

  async list(dir: string): Promise<FolderEntry[]> {
    const files = await this.filesIn(await this.dirIds(dir, false));
    const byName = new Map<string, DriveFile[]>();
    for (const f of files) {
      if (f.mimeType === FOLDER_TYPE || isHidden(f.name)) continue;
      byName.set(f.name, [...(byName.get(f.name) ?? []), f]);
    }
    return [...byName.entries()]
      .map(([name, all]) => ({ name, size: Number(newest(all)!.size ?? 0) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async listDirs(dir: string): Promise<string[]> {
    const files = await this.filesIn(await this.dirIds(dir, false));
    const names = new Set(files.filter(f => f.mimeType === FOLDER_TYPE && !isHidden(f.name)).map(f => f.name));
    return [...names].sort();
  }

  async read(path: string): Promise<Uint8Array | null> {
    const parts = split(path);
    const name = parts.pop();
    if (!name) return null;
    const file = await this.fileNamed(await this.dirIds(parts.join('/'), false), name);
    if (!file) return null;
    const res = await this.call(`/drive/v3/files/${encodeURIComponent(file.id)}?alt=media`, {});
    if (res.status === 404) return null;
    return new Uint8Array(await res.arrayBuffer());
  }

  async write(path: string, data: Uint8Array): Promise<void> {
    const parts = split(path);
    const name = parts.pop();
    if (!name) throw new Error('A file needs a name.');
    const parents = await this.dirIds(parts.join('/'), true);
    const existing = await this.fileNamed(parents, name);
    if (existing) {
      await this.call(`/upload/drive/v3/files/${encodeURIComponent(existing.id)}?uploadType=media`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: data as BodyInit,
      });
      return;
    }
    await this.create({ name, parents: [parents[0]] }, data);
  }

  // --- Drive calls ---

  /** One Drive request, signed; signs in again once if Drive refuses the token, and waits out busy moments. */
  private async call(pathAndQuery: string, init: RequestInit): Promise<Response> {
    let fresh = false;
    for (let attempt = 0; ; attempt++) {
      const token = await this.token({ fresh });
      const headers = new Headers(init.headers);
      headers.set('Authorization', `Bearer ${token}`);
      const res = await this.fetchFn(`${this.api}${pathAndQuery}`, { ...init, headers });
      if (res.ok || res.status === 404) return res;
      if (res.status === 401 && !fresh) {
        fresh = true;
        continue;
      }
      if (res.status === 401) throw new DriveSignInNeeded();
      const busy = res.status === 429 || res.status >= 500 || (res.status === 403 && /rateLimit/i.test(await res.clone().text()));
      if (busy && attempt < 4) {
        await sleep(this.retryDelay * 2 ** attempt);
        continue;
      }
      throw new Error(`Google Drive answered ${res.status}.`);
    }
  }

  private async query(q: string): Promise<DriveFile[]> {
    const out: DriveFile[] = [];
    let page: string | undefined;
    do {
      const params = new URLSearchParams({ q, fields: FIELDS, pageSize: '1000', spaces: 'drive' });
      if (page) params.set('pageToken', page);
      const res = await this.call(`/drive/v3/files?${params}`, {});
      const body = (await res.json()) as { files?: DriveFile[]; nextPageToken?: string };
      out.push(...(body.files ?? []));
      page = body.nextPageToken;
    } while (page);
    return out;
  }

  private async filesIn(parents: string[]): Promise<DriveFile[]> {
    const all = await Promise.all(parents.map(id => this.query(`${quote(id)} in parents and trashed = false`)));
    return all.flat();
  }

  private async fileNamed(parents: string[], name: string) {
    if (parents.length === 0) return null;
    const inParents = parents.map(id => `${quote(id)} in parents`).join(' or ');
    const files = await this.query(`(${inParents}) and name = ${quote(name)} and mimeType != ${quote(FOLDER_TYPE)} and trashed = false`);
    return newest(files);
  }

  private async create(meta: { name: string; parents: string[]; mimeType?: string }, data?: Uint8Array): Promise<DriveFile> {
    if (!data) {
      const res = await this.call(`/drive/v3/files?fields=id,name,mimeType,createdTime`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(meta),
      });
      return (await res.json()) as DriveFile;
    }
    const boundary = `budgetier-${Math.random().toString(36).slice(2)}`;
    const head = new TextEncoder().encode(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n` +
        `--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`,
    );
    const tail = new TextEncoder().encode(`\r\n--${boundary}--`);
    const body = new Uint8Array(head.length + data.length + tail.length);
    body.set(head, 0);
    body.set(data, head.length);
    body.set(tail, head.length + data.length);
    const res = await this.call(`/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,createdTime`, {
      method: 'POST',
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
      body: body as BodyInit,
    });
    return (await res.json()) as DriveFile;
  }

  // --- folders by path ---

  /** The ids of the folder at `path`, oldest first; makes it when `create`. Empty when it doesn't exist. */
  private async dirIds(path: string, create: boolean): Promise<string[]> {
    const key = split(path).join('/');
    const known = this.dirs.get(key);
    if (known && this.now() - known.at < this.dirTtl) {
      const ids = await known.ids.catch(() => [] as string[]);
      if (ids.length > 0) return ids;
    }
    return this.lookUp(key, create);
  }

  private lookUp(key: string, create: boolean): Promise<string[]> {
    const running = this.pending.get(key);
    if (running && (running.create || !create)) return running.ids;
    const ids = (async () => {
      const parts = split(key);
      if (parts.length === 0) return this.rootIds(create);
      const name = parts.pop()!;
      const parents = await this.dirIds(parts.join('/'), create);
      if (parents.length === 0) return [];
      const inParents = parents.map(id => `${quote(id)} in parents`).join(' or ');
      const dirs = await this.query(`(${inParents}) and name = ${quote(name)} and mimeType = ${quote(FOLDER_TYPE)} and trashed = false`);
      if (dirs.length === 0 && create) dirs.push(await this.create({ name, parents: [parents[0]], mimeType: FOLDER_TYPE }));
      return dirs.sort(byCreated).map(d => d.id);
    })();
    this.pending.set(key, { create, ids });
    // Only a folder that exists is remembered; a missing one is looked for again next time.
    void ids.finally(() => {
      if (this.pending.get(key)?.ids === ids) this.pending.delete(key);
    }).catch(() => undefined);
    void ids.then(
      found => {
        if (found.length > 0) this.dirs.set(key, { at: this.now(), ids });
        else this.dirs.delete(key);
      },
      () => this.dirs.delete(key),
    );
    return ids;
  }

  private async rootIds(create: boolean): Promise<string[]> {
    const dirs = await this.query(
      `'root' in parents and name = ${quote(this.rootName)} and mimeType = ${quote(FOLDER_TYPE)} and trashed = false`,
    );
    if (dirs.length === 0 && create) dirs.push(await this.create({ name: this.rootName, parents: ['root'], mimeType: FOLDER_TYPE }));
    return dirs.sort(byCreated).map(d => d.id);
  }
}
