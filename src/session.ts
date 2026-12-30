/**
 * What is open and where it is kept between launches.
 *
 * Every document lives in a "slot": one localStorage record. Project startup always uses the same slot,
 * so the workspace comes back every time. Fresh startup gives each browser tab (or app launch) its own
 * slot; the ones that are not safely in a file are listed as "New workspace N".
 */

export type StartupMode = 'fresh' | 'project';

export interface WorkspaceRecord {
  id: string;
  /** Number shown in "New workspace N". */
  n: number;
  text: string;
  /** The text as last saved, opened or created; anything different is unsaved work. */
  saved: string;
  /** File or template name, or null for a new workspace. */
  name: string | null;
  /** The document was opened from or saved to a file. */
  hasFile: boolean;
  updated: number;
}

export type RecordPatch = Pick<WorkspaceRecord, 'text' | 'saved' | 'name' | 'hasFile'>;

export const PROJECT_SLOT = 'project';
const PREFIX = 'sailway:ws:';
const LEGACY_DRAFT = 'sailway:draft';
const SLOT_KEY = 'sailway:session-slot';
const TABS_KEY = 'sailway:session-tabs';
const ALIVE_KEY = 'sailway:session-alive';
/** Temporary workspaces kept before the oldest are dropped (localStorage is only a few megabytes). */
export const TEMPORARY_LIMIT = 100;
const CLEAN_LIFETIME = 7 * 86_400_000;

export interface Stores { local: Storage; session: Storage }
/** Called when a temporary workspace appears, changes or goes away (the desktop app mirrors it to disk). */
export type Mirror = (record: WorkspaceRecord, keep: boolean) => void;

let mirror: Mirror = () => {};
export const setMirror = (next: Mirror) => { mirror = next; };

const browserStores = (): Stores => ({ local: window.localStorage, session: window.sessionStorage });

export const newSlot = () => `s-${crypto.randomUUID()}`;

export function readRecord(id: string, stores = browserStores()): WorkspaceRecord | null {
  try {
    const raw = JSON.parse(stores.local.getItem(PREFIX + id) ?? 'null') as Partial<WorkspaceRecord> | null;
    if (!raw || typeof raw.text !== 'string') return null;
    return {
      id, n: Number(raw.n) || 0, text: raw.text, saved: typeof raw.saved === 'string' ? raw.saved : raw.text,
      name: typeof raw.name === 'string' ? raw.name : null, hasFile: raw.hasFile === true, updated: Number(raw.updated) || 0,
    };
  } catch { return null; }
}

function allRecords(stores: Stores): WorkspaceRecord[] {
  const ids: string[] = [];
  try {
    for (let i = 0; i < stores.local.length; i++) {
      const key = stores.local.key(i);
      if (key?.startsWith(PREFIX)) ids.push(key.slice(PREFIX.length));
    }
  } catch { return []; }
  return ids.flatMap((id) => readRecord(id, stores) ?? []);
}

/** A new workspace holding work that is not in a file: these make up the temporary folder. */
export const isTemporary = (record: WorkspaceRecord) =>
  record.id !== PROJECT_SLOT && record.text.trim() !== '' && record.text !== record.saved;

export const listTemporary = (stores = browserStores()) =>
  allRecords(stores).filter(isTemporary).sort((a, b) => b.updated - a.updated);

export const recordLabel = (record: Pick<WorkspaceRecord, 'n' | 'name'>) =>
  record.name ?? (record.n ? `New workspace ${record.n}` : 'New workspace');

export function removeRecord(id: string, stores = browserStores()): void {
  const record = readRecord(id, stores);
  try { stores.local.removeItem(PREFIX + id); } catch { /* storage unavailable */ }
  if (record && id !== PROJECT_SLOT) mirror(record, false);
}

/** Stores the document. Blank new workspaces are not kept, so opening the app leaves no clutter. */
export function writeRecord(id: string, patch: RecordPatch, stores = browserStores(), now = Date.now()): WorkspaceRecord | null {
  const previous = readRecord(id, stores);
  if (id !== PROJECT_SLOT && !patch.hasFile && patch.name === null && patch.text.trim() === '') {
    removeRecord(id, stores);
    return null;
  }
  if (previous && previous.text === patch.text && previous.saved === patch.saved && previous.name === patch.name && previous.hasFile === patch.hasFile) return previous;
  const n = previous?.n || (id === PROJECT_SLOT ? 0 : Math.max(0, ...allRecords(stores).map((item) => item.n)) + 1);
  const record: WorkspaceRecord = { id, n, ...patch, updated: now };
  try {
    stores.local.setItem(PREFIX + id, JSON.stringify({ n, ...patch, updated: now }));
  } catch { return null; }
  if (id !== PROJECT_SLOT) mirror(record, isTemporary(record));
  return record;
}

/** Drops old records that hold nothing unsaved, and the oldest temporary ones past the limit. */
export function prune(keep: string[], stores = browserStores(), now = Date.now()): void {
  const records = allRecords(stores).filter((record) => record.id !== PROJECT_SLOT && !keep.includes(record.id));
  for (const record of records) if (!isTemporary(record) && now - record.updated > CLEAN_LIFETIME) removeRecord(record.id, stores);
  for (const record of records.filter(isTemporary).sort((a, b) => b.updated - a.updated).slice(TEMPORARY_LIMIT)) removeRecord(record.id, stores);
}

export interface Session { slot: string; tabs: string[] }

/**
 * Chooses what this tab or launch opens. A reload returns to the same slot; a new or duplicated tab
 * gets a new one.
 */
export function startSession(mode: StartupMode, stores = browserStores(), now = Date.now()): Session {
  const { local, session } = stores;
  try {
    // The flag is removed when a page unloads, so finding it means this tab was copied from a live one.
    if (session.getItem(ALIVE_KEY)) { session.removeItem(SLOT_KEY); session.removeItem(TABS_KEY); }
    session.setItem(ALIVE_KEY, '1');
  } catch { /* storage unavailable */ }

  // Versions before startup modes kept one draft; keep it, and show it on the first launch after updating.
  let inherited: string | null = null;
  try {
    const draft = local.getItem(LEGACY_DRAFT);
    if (draft !== null) {
      if (draft.trim()) {
        inherited = mode === 'project' ? PROJECT_SLOT : newSlot();
        writeRecord(inherited, { text: draft, saved: '\n', name: null, hasFile: false }, stores, now);
      }
      local.removeItem(LEGACY_DRAFT);
    }
  } catch { /* storage unavailable */ }

  let slot: string | null = null;
  let tabs: string[] = [];
  try {
    slot = session.getItem(SLOT_KEY);
    const stored = JSON.parse(session.getItem(TABS_KEY) ?? '[]') as unknown;
    if (Array.isArray(stored)) tabs = stored.filter((item): item is string => typeof item === 'string');
  } catch { /* storage unavailable */ }
  if (mode === 'project') slot = PROJECT_SLOT;
  else if (!slot || slot === PROJECT_SLOT) slot = inherited ?? newSlot();
  tabs = tabs.includes(slot) ? tabs : [slot];
  saveSession({ slot, tabs }, stores);
  prune(tabs, stores, now);
  return { slot, tabs };
}

export function saveSession(value: Session, stores = browserStores()): void {
  try {
    stores.session.setItem(SLOT_KEY, value.slot);
    stores.session.setItem(TABS_KEY, JSON.stringify(value.tabs));
  } catch { /* storage unavailable */ }
}

export function endSession(stores = browserStores()): void {
  try { stores.session.removeItem(ALIVE_KEY); } catch { /* storage unavailable */ }
}
