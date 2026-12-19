import { open } from '@tauri-apps/plugin-dialog';
import { isDesktop } from './desktop';
import { readNativeData } from './exportFile';
import { getHandle, putHandle } from './recentFiles';

/** Where a linked file lives on this computer. Only the file name goes into the workspace text. */
type Location = { kind: 'path'; path: string } | { kind: 'handle'; handle: FileSystemFileHandle };

const sessionFiles = new Map<string, File>();
const key = (name: string) => `link:${name.toLowerCase()}`;
const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path;

export interface DataSource { name: string; bytes: Uint8Array }

/** Asks for a CSV or Excel file, remembers where it is (under `registerAs` when relinking), and reads it. Returns null if cancelled. */
export async function pickDataFile(registerAs?: string): Promise<DataSource | null> {
  if (isDesktop) {
    const path = await open({ multiple: false, filters: [{ name: 'CSV or Excel', extensions: ['csv', 'tsv', 'txt', 'xlsx', 'xlsm'] }] });
    if (typeof path !== 'string') return null;
    const bytes = await readNativeData(path);
    if (!bytes) throw new Error('The file no longer exists.');
    await putHandle(key(registerAs ?? baseName(path)), { kind: 'data-path', path } as never);
    return { name: baseName(path), bytes };
  }
  const picker = (window as unknown as { showOpenFilePicker?: (options: object) => Promise<FileSystemFileHandle[]> }).showOpenFilePicker;
  if (picker) {
    try {
      const [handle] = await picker({ multiple: false, types: [{ description: 'CSV or Excel', accept: { 'text/csv': ['.csv', '.tsv', '.txt'], 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx', '.xlsm'] } }] });
      const file = await handle.getFile();
      await putHandle(key(registerAs ?? file.name), handle);
      return { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) };
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return null;
      throw error;
    }
  }
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.csv,.tsv,.txt,.xlsx,.xlsm';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) { resolve(null); return; }
      sessionFiles.set(key(registerAs ?? file.name), file);
      try { resolve({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) }); } catch (error) { reject(error); }
    };
    input.addEventListener('cancel', () => resolve(null));
    input.click();
  });
}

/** The current bytes of a previously picked file, or null when this computer does not know where it is. */
export async function readLinked(name: string): Promise<Uint8Array | null> {
  const session = sessionFiles.get(key(name));
  if (session) return new Uint8Array(await session.arrayBuffer());
  let stored: unknown;
  try { stored = await getHandle(key(name)); } catch { return null; }
  if (!stored) return null;
  const location: Location | undefined = (stored as { kind?: string }).kind === 'data-path'
    ? { kind: 'path', path: (stored as unknown as { path: string }).path }
    : { kind: 'handle', handle: stored as FileSystemFileHandle };
  if (location.kind === 'path') return readNativeData(location.path);
  try {
    const permission = await (location.handle as unknown as { requestPermission?: (options: object) => Promise<string> }).requestPermission?.({ mode: 'read' });
    if (permission && permission !== 'granted') return null;
    return new Uint8Array(await (await location.handle.getFile()).arrayBuffer());
  } catch { return null; }
}

export { readRows } from './tableFile';
