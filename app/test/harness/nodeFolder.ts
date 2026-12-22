// A folder store's folder on this computer's disk, for tests: the same
// behaviour the phone's native folder plugin must have.
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

import { isHidden } from '../../src/storage/folder';
import type { Folder } from '../../src/storage/folder';

export class NodeFolder implements Folder {
  constructor(readonly root: string) {}

  private abs(rel: string) {
    const full = path.resolve(this.root, rel);
    if (full !== this.root && !full.startsWith(this.root + path.sep)) throw new Error(`Outside the folder: ${rel}`);
    return full;
  }

  async list(dir: string) {
    try {
      const entries = await fs.readdir(this.abs(dir), { withFileTypes: true });
      const out = [];
      for (const e of entries) {
        if (!e.isFile() || isHidden(e.name)) continue;
        const stat = await fs.stat(path.join(this.abs(dir), e.name));
        out.push({ name: e.name, size: stat.size });
      }
      return out.sort((a, b) => a.name.localeCompare(b.name));
    } catch {
      return [];
    }
  }

  async listDirs(dir: string) {
    try {
      const entries = await fs.readdir(this.abs(dir), { withFileTypes: true });
      return entries.filter(e => e.isDirectory() && !isHidden(e.name)).map(e => e.name).sort();
    } catch {
      return [];
    }
  }

  async read(rel: string) {
    try {
      return new Uint8Array(await fs.readFile(this.abs(rel)));
    } catch {
      return null;
    }
  }

  async write(rel: string, data: Uint8Array) {
    const full = this.abs(rel);
    await fs.mkdir(path.dirname(full), { recursive: true });
    const temp = path.join(path.dirname(full), `.${path.basename(full)}.${randomUUID()}.tmp`);
    await fs.writeFile(temp, data);
    await fs.rename(temp, full);
  }
}
