// A stand-in for Google Drive's API, for tests: the calls driveFolder.ts
// makes, with Drive's ways (files keyed by id, names that can repeat, one
// page of results at a time), kept in memory.
type File = {
  id: string;
  name: string;
  mimeType: string;
  parents: string[];
  data: Uint8Array;
  createdTime: string;
  modifiedTime: string;
  trashed: boolean;
};

const FOLDER = 'application/vnd.google-apps.folder';

export class FakeDrive {
  readonly files = new Map<string, File>();
  /** The token Drive takes; any other gets 401. */
  validToken = 'token-1';
  pageSize = 3;
  calls = 0;
  /** Answers the next n calls with 429, to test waiting. */
  busyFor = 0;
  private clock = 0;
  private next = 0;

  private stamp() {
    return new Date(Date.UTC(2026, 0, 1) + ++this.clock * 1000).toISOString();
  }

  add(meta: { name: string; parents: string[]; mimeType?: string }, data = new Uint8Array()) {
    const t = this.stamp();
    const file: File = {
      id: `f${++this.next}`,
      name: meta.name,
      mimeType: meta.mimeType ?? 'application/octet-stream',
      parents: meta.parents,
      data,
      createdTime: t,
      modifiedTime: t,
      trashed: false,
    };
    this.files.set(file.id, file);
    return file;
  }

  /** Every path under the Budgetier folder (names joined by "/"), for checks. */
  paths(root = 'Budgetier') {
    const out: string[] = [];
    const walk = (id: string, prefix: string) => {
      for (const f of this.files.values()) {
        if (!f.parents.includes(id) || f.trashed) continue;
        const p = prefix ? `${prefix}/${f.name}` : f.name;
        if (f.mimeType === FOLDER) walk(f.id, p);
        else out.push(p);
      }
    };
    for (const f of this.files.values()) if (f.parents.includes('root') && f.name === root && f.mimeType === FOLDER) walk(f.id, '');
    return out.sort();
  }

  fetch: typeof fetch = async (input, init) => {
    this.calls++;
    const url = new URL(String(input));
    const method = (init?.method ?? 'GET').toUpperCase();
    const auth = new Headers(init?.headers).get('Authorization');
    if (auth !== `Bearer ${this.validToken}`) return json(401, { error: { code: 401 } });
    if (this.busyFor > 0) {
      this.busyFor--;
      return json(429, { error: { code: 429 } });
    }

    const media = url.pathname.match(/^\/drive\/v3\/files\/([^/]+)$/);
    if (method === 'GET' && media && url.searchParams.get('alt') === 'media') {
      const f = this.files.get(decodeURIComponent(media[1]));
      if (!f || f.trashed) return json(404, { error: { code: 404 } });
      return new Response(new Uint8Array(f.data), { status: 200 });
    }
    if (method === 'GET' && url.pathname === '/drive/v3/files') {
      const match = compile(url.searchParams.get('q') ?? '');
      const all = [...this.files.values()].filter(match);
      const start = Number(url.searchParams.get('pageToken') ?? 0);
      const page = all.slice(start, start + this.pageSize);
      return json(200, {
        files: page.map(f => ({ id: f.id, name: f.name, mimeType: f.mimeType, size: String(f.data.length), createdTime: f.createdTime, modifiedTime: f.modifiedTime })),
        ...(start + this.pageSize < all.length ? { nextPageToken: String(start + this.pageSize) } : {}),
      });
    }
    if (method === 'POST' && url.pathname === '/drive/v3/files') {
      const meta = JSON.parse(String(init?.body));
      const f = this.add(meta);
      return json(200, { id: f.id, name: f.name, mimeType: f.mimeType, createdTime: f.createdTime });
    }
    if (method === 'POST' && url.pathname === '/upload/drive/v3/files' && url.searchParams.get('uploadType') === 'multipart') {
      const type = new Headers(init?.headers).get('Content-Type') ?? '';
      const boundary = type.split('boundary=')[1];
      const { meta, data } = multipart(init?.body as Uint8Array, boundary);
      const f = this.add(meta, data);
      return json(200, { id: f.id, name: f.name, mimeType: f.mimeType, createdTime: f.createdTime });
    }
    const upload = url.pathname.match(/^\/upload\/drive\/v3\/files\/([^/]+)$/);
    if (method === 'PATCH' && upload) {
      const f = this.files.get(decodeURIComponent(upload[1]));
      if (!f) return json(404, { error: { code: 404 } });
      f.data = new Uint8Array(init?.body as Uint8Array);
      f.modifiedTime = this.stamp();
      return json(200, { id: f.id });
    }
    return json(400, { error: { code: 400, message: `not faked: ${method} ${url.pathname}` } });
  };
}

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function multipart(body: Uint8Array, boundary: string) {
  const text = new TextDecoder('latin1').decode(body);
  const parts = text.split(`--${boundary}`).slice(1, -1);
  const meta = JSON.parse(parts[0].split('\r\n\r\n')[1].trim());
  const second = parts[1];
  const headEnd = second.indexOf('\r\n\r\n') + 4;
  const startByte = text.indexOf(second) + headEnd;
  const endByte = text.indexOf(`\r\n--${boundary}--`);
  return { meta, data: body.slice(startByte, endByte) };
}

// The bits of Drive's query language that driveFolder.ts uses.
type Pred = (f: File) => boolean;

function compile(q: string): Pred {
  const tokens = q.match(/'(?:\\.|[^'\\])*'|\(|\)|!=|=|\w+/g) ?? [];
  let i = 0;
  const str = (tok: string) => tok.slice(1, -1).replace(/\\(.)/g, '$1');
  const term = (): Pred => {
    if (tokens[i] === '(') {
      i++;
      const p = or();
      i++; // ')'
      return p;
    }
    const a = tokens[i++];
    if (a.startsWith("'") && tokens[i] === 'in' && tokens[i + 1] === 'parents') {
      i += 2;
      const id = str(a);
      return f => f.parents.includes(id);
    }
    const op = tokens[i++];
    const b = tokens[i++];
    if (a === 'trashed') return f => f.trashed === (b === 'true');
    const field = a as 'name' | 'mimeType';
    const value = str(b);
    return op === '=' ? f => f[field] === value : f => f[field] !== value;
  };
  const and = (): Pred => {
    let p = term();
    while (tokens[i] === 'and') {
      i++;
      const l = p;
      const r = term();
      p = f => l(f) && r(f);
    }
    return p;
  };
  const or = (): Pred => {
    let p = and();
    while (tokens[i] === 'or') {
      i++;
      const l = p;
      const r = and();
      p = f => l(f) || r(f);
    }
    return p;
  };
  return or();
}
