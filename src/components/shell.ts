import { WorkspaceStore } from '../core';
import { readRecord } from '../session';

export interface DocumentMeta {
  /** The stored workspace this document is kept in. */
  slot: string;
  name: string | null;
  hasFile: boolean;
  handle: FileSystemFileHandle | null;
}

/** A loaded document with its undo history. Scratchpad tabs each keep one. */
export interface OpenDocument {
  slot: string;
  store: WorkspaceStore;
  /** Metadata for each document the store's history has held. */
  files: Map<number, DocumentMeta>;
}

/** What the window around a document offers it: the scratchpad's tabs and the way to the full app. */
export interface Shell {
  /** Started from the Scratchpad shortcut: always Fresh. */
  scratchpad: boolean;
  /** Showing the compact scratchpad layout. */
  compact: boolean;
  tabs: string[];
  active: string;
  openTab(slot: string): void;
  selectTab(slot: string): void;
  /** Puts a tab at another position in the row. */
  moveTab(slot: string, index: number): void;
  closeTab(slot: string): void;
  /** The open document moved to another slot. */
  moveSlot(from: string, to: string): void;
  expand(): void;
  /** Switches this window to the scratchpad layout (desktop). */
  collapse(): void;
}

export function loadDocument(slot: string): OpenDocument {
  const record = readRecord(slot);
  const store = new WorkspaceStore({ nodes: [], wires: [], groups: [] });
  store.replaceFromText(record?.text || '\n');
  store.clearHistory();
  store.markSaved(record ? record.saved : undefined);
  const meta: DocumentMeta = { slot, name: record?.name ?? null, hasFile: record?.hasFile ?? false, handle: null };
  return { slot, store, files: new Map([[store.documentId.peek(), meta]]) };
}
