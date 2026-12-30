/**
 * Desktop (Tauri) bridge. In the installed app the browser's file pickers are replaced by the native
 * dialogs, using small file handles that the rest of the app treats like File System Access handles.
 */
import { invoke } from '@tauri-apps/api/core';
import { open, save } from '@tauri-apps/plugin-dialog';

export const isDesktop = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

interface WorkspaceFile { content: string; path: string; modified: number }

const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;
const FILTERS = [{ name: 'Sailway workspace', extensions: ['sail', 'txt'] }];

/** A native file. Only `kind`, `name` and `path` are own data, so it can be stored in IndexedDB and revived. */
export class DesktopHandle {
  readonly kind = 'file';
  readonly name: string;
  constructor(readonly path: string) { this.name = fileName(path); }

  async getFile(): Promise<File> {
    const file = await invoke<WorkspaceFile | null>('read_workspace_file', { path: this.path });
    if (!file) throw new DOMException('The file no longer exists.', 'NotFoundError');
    return new File([file.content], this.name, { lastModified: file.modified });
  }

  async createWritable() {
    let text = '';
    const path = this.path;
    return {
      write: async (data: string) => { text = data; },
      close: async () => { await invoke('write_workspace_file', { path, content: text }); },
      abort: async () => { /* nothing is written until close */ },
    };
  }

  async isSameEntry(other: unknown) { return other instanceof DesktopHandle && other.path.toLowerCase() === this.path.toLowerCase(); }
  async queryPermission() { return 'granted'; }
  async requestPermission() { return 'granted'; }
}

export const reviveHandle = (value: unknown): FileSystemFileHandle | undefined => {
  if (value instanceof DesktopHandle) return value as unknown as FileSystemFileHandle;
  const stored = value as { kind?: string; path?: unknown } | undefined;
  return typeof stored?.path === 'string' && stored.kind === 'file' ? new DesktopHandle(stored.path) as unknown as FileSystemFileHandle : undefined;
};

export const isDesktopHandle = (value: unknown) => value instanceof DesktopHandle;

/** Replaces the picker functions on `window` with native dialogs. Call once at startup. */
export function installDesktopPickers(): void {
  if (!isDesktop) return;
  window.showOpenFilePicker = (async () => {
    const path = await open({ multiple: false, filters: FILTERS });
    if (typeof path !== 'string') throw new DOMException('Cancelled', 'AbortError');
    return [new DesktopHandle(path)];
  }) as never;
  window.showSaveFilePicker = (async (options: { suggestedName?: string }) => {
    const path = await save({ defaultPath: options.suggestedName, filters: [{ name: 'Sailway workspace', extensions: ['sail'] }] });
    if (!path) throw new DOMException('Cancelled', 'AbortError');
    return new DesktopHandle(/\.sail$/i.test(path) ? path : `${path}.sail`);
  }) as never;
}

/** True when started from the Scratchpad shortcut. */
export async function launchedAsScratchpad(): Promise<boolean> {
  if (!isDesktop) return false;
  try { return await invoke<boolean>('launched_as_scratchpad'); } catch { return false; }
}

/** Grows the compact scratchpad window to the full app's size. */
export const expandWindow = async () => { if (isDesktop) await invoke('expand_window'); };

/** Shrinks the window to the scratchpad's size. */
export const compactWindow = async () => { if (isDesktop) await invoke('compact_window'); };

/** Keeps a copy of each temporary workspace in the app's data folder. */
export function mirrorTemporary(name: string, content: string | null): void {
  if (!isDesktop) return;
  void invoke('write_temporary_workspace', { name, content }).catch(() => { /* the browser copy remains */ });
}

export const showTemporaryFolder = () => invoke('show_temporary_folder');

/** The workspace Windows asked us to open (double-clicked `.sail` file), if any. */
export async function startupWorkspace(): Promise<DesktopHandle | null> {
  if (!isDesktop) return null;
  try {
    const path = await invoke<string | null>('startup_workspace_path');
    return path ? new DesktopHandle(path) : null;
  } catch { return null; }
}
