import { render } from 'preact';
import { Root } from './components/Root';
import './styles.css';
import './office.css';
import { installDesktopPickers, launchedAsScratchpad, mirrorTemporary } from './desktop';
import { loadPreferences } from './prefs';
import { setMirror, startSession } from './session';

installDesktopPickers();
setMirror((record, keep) => mirrorTemporary(`New workspace ${record.n}.sail`, keep ? record.text : null));

const root = document.getElementById('app');
if (!root) throw new Error('Missing #app mount point');

void Promise.all([import('mathlive'), launchedAsScratchpad()])
  .then(([{ MathfieldElement }, launched]) => {
    // The development server can preview the desktop-only scratchpad with ?scratchpad.
    const scratchpad = launched || (import.meta.env.DEV && new URLSearchParams(location.search).has('scratchpad'));
    const session = startSession(scratchpad ? 'fresh' : loadPreferences().startup);
    const base = import.meta.env.BASE_URL;
    MathfieldElement.fontsDirectory = import.meta.env.DEV
      ? `${base}node_modules/mathlive/fonts/`
      : './fonts/';
    render(<Root session={session} scratchpad={scratchpad} />, root);
  })
  .catch((error: unknown) => {
    root.textContent = `Unable to load the equation editor: ${error instanceof Error ? error.message : String(error)}`;
    console.error(error);
  });
