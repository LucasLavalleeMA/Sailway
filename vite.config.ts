import { cpSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import type { Plugin } from 'vite';
import preact from '@preact/preset-vite';

const projectRoot = dirname(fileURLToPath(import.meta.url));
const { version } = JSON.parse(readFileSync(resolve(projectRoot, 'package.json'), 'utf8')) as { version: string };

const mathLiveFontAssets: Plugin = {
  name: 'sailway-mathlive-font-assets',
  apply: 'build',
  closeBundle() {
    const source = resolve(projectRoot, 'node_modules/mathlive/fonts');
    const destination = resolve(projectRoot, 'dist/assets/fonts');
    mkdirSync(destination, { recursive: true });
    cpSync(source, destination, { recursive: true });
  },
};

export default defineConfig({
  plugins: [preact(), mathLiveFontAssets],
  define: { __APP_VERSION__: JSON.stringify(version) },
  base: './',
  build: {
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks: {
          'math-engine': ['mathjs'],
        },
      },
    },
  },
});
