/** Recent and pinned documents: metadata in localStorage, file handles in IndexedDB (they cannot be stringified). */
export interface RecentFile {
  id: string;
  name: string;
  /** File's own last-modified time when known, else when it was last saved or opened here. */
  modified: number;
  accessed: number;
  pinned: boolean;
  /** True when a file handle is stored and the file can be reopened with one click. */
  reopenable: boolean;
}

import { isDesktopHandle, reviveHandle } from './desktop';

const KEY = 'sailway:recent-files';
const LIMIT = 30;

export function readRecentFiles(): RecentFile[] {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown;
    if (!Array.isArray(value)) return [];
    return value.filter((item): item is RecentFile => item && typeof item.id === 'string' && typeof item.name === 'string'
      && Number.isFinite(item.modified) && Number.isFinite(item.accessed) && typeof item.pinned === 'boolean').slice(0, LIMIT);
  } catch { return []; }
}

export function writeRecentFiles(files: RecentFile[]): void {
  try { localStorage.setItem(KEY, JSON.stringify(files.slice(0, LIMIT))); } catch { /* storage unavailable */ }
}

export const sortRecent = (files: RecentFile[]) => [...files].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.accessed - a.accessed);

export function rememberFile(files: RecentFile[], file: Omit<RecentFile, 'pinned'>): RecentFile[] {
  const previous = files.find((item) => item.id === file.id);
  return sortRecent([{ ...file, pinned: previous?.pinned ?? false }, ...files.filter((item) => item.id !== file.id)]).slice(0, LIMIT);
}

export function relativeTime(timestamp: number, now = Date.now()): string {
  const elapsed = Math.max(0, now - timestamp);
  if (elapsed < 60_000) return 'Just now';
  if (elapsed < 3_600_000) return `${Math.floor(elapsed / 60_000)} min ago`;
  if (elapsed < 86_400_000) { const hours = Math.floor(elapsed / 3_600_000); return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`; }
  if (elapsed < 172_800_000) return 'Yesterday';
  return new Date(timestamp).toLocaleDateString();
}

// ---- file handles ----
const DB = 'sailway-files';
const STORE = 'handles';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const request = work(db.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  } finally { db.close(); }
}

export const putHandle = (id: string, handle: FileSystemFileHandle) => run('readwrite', (store) => store.put(isDesktopHandle(handle) ? { ...(handle as object) } : handle, id));
export const getHandle = async (id: string) => {
  const stored = await run<unknown>('readonly', (store) => store.get(id));
  return (reviveHandle(stored) ?? stored) as FileSystemFileHandle | undefined;
};
export const deleteHandle = (id: string) => run('readwrite', (store) => store.delete(id));

/** The id already used for this file (so saving twice does not add two entries), or a new one. */
export async function idForHandle(handle: FileSystemFileHandle, files: RecentFile[]): Promise<string> {
  for (const file of files) {
    if (!file.reopenable) continue;
    try { const stored = await getHandle(file.id); if (stored && await stored.isSameEntry(handle)) return file.id; } catch { /* ignore */ }
  }
  return `h:${crypto.randomUUID()}`;
}
