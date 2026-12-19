import { invoke } from '@tauri-apps/api/core';
import { save } from '@tauri-apps/plugin-dialog';
import { isDesktop } from './desktop';

const encode = (bytes: Uint8Array): string => {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
};

const decode = (text: string): Uint8Array => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));

const bytesOf = (data: Uint8Array | string): Uint8Array => (typeof data === 'string' ? new TextEncoder().encode(data) : data);

/** Saves a file the user chose a name for. Returns false if they cancelled. */
export async function saveExport(name: string, data: Uint8Array | string, type: string): Promise<boolean> {
  const bytes = bytesOf(data);
  const extension = name.split('.').pop() ?? '';
  if (isDesktop) {
    const path = await save({ defaultPath: name, filters: [{ name: extension.toUpperCase(), extensions: [extension] }] });
    if (!path) return false;
    await invoke('write_export_file', { path: /\.[A-Za-z0-9]+$/.test(path) ? path : `${path}.${extension}`, data: encode(bytes) });
    return true;
  }
  const picker = (window as unknown as { showSaveFilePicker?: (options: object) => Promise<FileSystemFileHandle> }).showSaveFilePicker;
  if (picker) {
    try {
      const handle = await picker({ suggestedName: name, types: [{ description: extension.toUpperCase(), accept: { [type]: [`.${extension}`] } }] });
      const writable = await handle.createWritable();
      await writable.write(bytes as unknown as BufferSource);
      await writable.close();
      return true;
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return false;
      throw error;
    }
  }
  const url = URL.createObjectURL(new Blob([bytes as unknown as BlobPart], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}

/** Reads a data file (CSV or Excel) from a native path on the desktop. Returns null if it no longer exists. */
export async function readNativeData(path: string): Promise<Uint8Array | null> {
  const text = await invoke<string | null>('read_data_file', { path });
  return text === null ? null : decode(text);
}
