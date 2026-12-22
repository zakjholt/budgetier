// A folder the person picked: on the phone, in iCloud Drive, in a Files app
// or in Google Drive. The folder store (folderStore.ts) only needs these four
// calls, so each platform implements just them: a native plugin on Android
// and iPhone, Google's API for Drive, Node's fs in tests.
//
// Paths are relative to the picked folder and use "/".

export type FolderEntry = { name: string; size: number };

export interface Folder {
  /** The files (not folders) directly inside `dir`; empty when it doesn't exist. */
  list(dir: string): Promise<FolderEntry[]>;
  /** The sub-folders directly inside `dir`; empty when it doesn't exist. */
  listDirs(dir: string): Promise<string[]>;
  /** The file's bytes, or null when it doesn't exist. */
  read(path: string): Promise<Uint8Array | null>;
  /**
   * Writes the whole file so that a reader never sees half of it: write a
   * hidden temporary file, then rename it over the real name. Creates
   * missing folders.
   */
  write(path: string, data: Uint8Array): Promise<void>;
}

/** Names that start with "." are temporary or hidden and are never read. */
export const isHidden = (name: string) => name.startsWith('.');

/** A folder kept in memory, for tests and as the reference behaviour. */
export class MemoryFolder implements Folder {
  readonly files = new Map<string, Uint8Array>();

  async list(dir: string) {
    const prefix = dir ? `${dir}/` : '';
    const out: FolderEntry[] = [];
    for (const [path, data] of this.files) {
      if (!path.startsWith(prefix)) continue;
      const rest = path.slice(prefix.length);
      if (rest.includes('/') || isHidden(rest)) continue;
      out.push({ name: rest, size: data.length });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  async listDirs(dir: string) {
    const prefix = dir ? `${dir}/` : '';
    const out = new Set<string>();
    for (const path of this.files.keys()) {
      if (!path.startsWith(prefix)) continue;
      const rest = path.slice(prefix.length);
      const slash = rest.indexOf('/');
      if (slash > 0 && !isHidden(rest.slice(0, slash))) out.add(rest.slice(0, slash));
    }
    return [...out].sort();
  }

  async read(path: string) {
    const data = this.files.get(path);
    return data ? new Uint8Array(data) : null;
  }

  async write(path: string, data: Uint8Array) {
    this.files.set(path, new Uint8Array(data));
  }
}
