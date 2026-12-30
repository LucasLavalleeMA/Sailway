/** User preferences, stored in this browser/profile (not per workspace). */
export interface Preferences {
  /** What deleting a node that holds several variables does. */
  deleteGroupBehavior: 'ask' | 'node' | 'variables';
  /** Fresh opens a new workspace each session; Project reopens the last one. */
  startup: 'fresh' | 'project';
  /** Open the app on the Home page. */
  startOnHome: boolean;
  /** Worksheet colors: follow the system, or force light or dark. */
  theme: 'system' | 'light' | 'dark' | 'honey';
  /** The most value cells a node in the Nodes view draws for one variable. */
  nodeCellLimit: number;
}

const KEY = 'sailway:preferences';
export const DEFAULT_PREFERENCES: Preferences = { deleteGroupBehavior: 'ask', startup: 'fresh', startOnHome: true, theme: 'system', nodeCellLimit: 20 };

export function loadPreferences(): Preferences {
  try {
    const raw = JSON.parse(window.localStorage.getItem(KEY) ?? '{}') as Partial<Preferences>;
    return {
      deleteGroupBehavior: raw.deleteGroupBehavior === 'node' || raw.deleteGroupBehavior === 'variables' ? raw.deleteGroupBehavior : 'ask',
      startup: raw.startup === 'project' ? 'project' : 'fresh',
      startOnHome: raw.startOnHome !== false,
      theme: raw.theme === 'light' || raw.theme === 'dark' || raw.theme === 'honey' ? raw.theme : 'system',
      nodeCellLimit: typeof raw.nodeCellLimit === 'number' && Number.isInteger(raw.nodeCellLimit) && raw.nodeCellLimit >= 1 && raw.nodeCellLimit <= 10000 ? raw.nodeCellLimit : 20,
    };
  } catch { return { ...DEFAULT_PREFERENCES }; }
}

export function savePreferences(preferences: Preferences): void {
  try { window.localStorage.setItem(KEY, JSON.stringify(preferences)); } catch { /* storage unavailable */ }
}
