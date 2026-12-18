// Receipt photos, kept on this phone only (in the app's own IndexedDB
// storage). They're too big to sync in the budget, and the facts read from
// them (store, day, total) are what the budget needs.

const DB = 'budgetier-receipt-photos';
const STORE = 'photos';

// Where IndexedDB isn't there (tests), photos live in memory.
const memory = new Map<string, Blob>();

function open(): Promise<IDBDatabase> | null {
  if (typeof indexedDB === 'undefined') return null;
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open()!;
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = fn(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

export async function putPhoto(id: string, photo: Blob) {
  if (typeof indexedDB === 'undefined') {
    memory.set(id, photo);
    return;
  }
  await run('readwrite', store => store.put(photo, id));
}

export async function getPhoto(id: string): Promise<Blob | null> {
  if (typeof indexedDB === 'undefined') return memory.get(id) ?? null;
  return ((await run('readonly', store => store.get(id))) as Blob | undefined) ?? null;
}

export async function deletePhoto(id: string) {
  if (typeof indexedDB === 'undefined') {
    memory.delete(id);
    return;
  }
  await run('readwrite', store => store.delete(id));
}

/**
 * The photo turned upright and made smaller (about 2000 pixels on its long
 * side, as a JPEG): enough to read and keep, a fraction of the camera's size.
 * Where the browser can't redraw images, the photo is kept as it came.
 */
export async function shrinkPhoto(file: Blob, longSide = 2000): Promise<Blob> {
  if (typeof createImageBitmap === 'undefined' || typeof document === 'undefined') return file;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    return file;
  }
  const scale = Math.min(1, longSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext('2d');
  if (!context) return file;
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.8));
  return blob ?? file;
}

export async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
