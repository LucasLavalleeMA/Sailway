/** User preferences, stored in this browser/profile (not per workspace). */
export interface Preferences {
  /** What deleting a node that holds several variables does. */
  deleteGroupBehavior: 'ask' | 'node' | 'variables';
  /** Open the app on the Home page. */
  startOnHome: boolean;
  /** Worksheet colors: follow the system, or force light or dark. */
  theme: 'system' | 'light' | 'dark' | 'honey';
}

const KEY = 'sailway:preferences';
export const DEFAULT_PREFERENCES: Preferences = { deleteGroupBehavior: 'ask', startOnHome: true, theme: 'system' };

export function loadPreferences(): Preferences {
  try {
    const raw = JSON.parse(window.localStorage.getItem(KEY) ?? '{}') as Partial<Preferences>;
    return {
      deleteGroupBehavior: raw.deleteGroupBehavior === 'node' || raw.deleteGroupBehavior === 'variables' ? raw.deleteGroupBehavior : 'ask',
      startOnHome: raw.startOnHome !== false,
      theme: raw.theme === 'light' || raw.theme === 'dark' || raw.theme === 'honey' ? raw.theme : 'system',
    };
  } catch { return { ...DEFAULT_PREFERENCES }; }
}

export function savePreferences(preferences: Preferences): void {
  try { window.localStorage.setItem(KEY, JSON.stringify(preferences)); } catch { /* storage unavailable */ }
}
