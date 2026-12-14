import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { privateFiles, privateAnnouncements } from '../../vite.config.js';

export default defineConfig({
  server: { fs: { deny: privateFiles } },
  root: fileURLToPath(new URL('.', import.meta.url)),
  base: './',
  plugins: [privateAnnouncements, react()],
  build: { outDir: '../../dist/guide-preview', emptyOutDir: true },
});
