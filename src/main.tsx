import { render } from 'preact';
import { App } from './components/App';
import './styles.css';
import './office.css';
import { installDesktopPickers } from './desktop';

installDesktopPickers();

const root = document.getElementById('app');
if (!root) throw new Error('Missing #app mount point');

void import('mathlive')
  .then(({ MathfieldElement }) => {
    const base = import.meta.env.BASE_URL;
    MathfieldElement.fontsDirectory = import.meta.env.DEV
      ? `${base}node_modules/mathlive/fonts/`
      : './fonts/';
    render(<App />, root);
  })
  .catch((error: unknown) => {
    root.textContent = `Unable to load the equation editor: ${error instanceof Error ? error.message : String(error)}`;
    console.error(error);
  });
