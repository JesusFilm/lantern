import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { privateAnnouncements } from '../../vite.config.js';

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  base: './',
  plugins: [privateAnnouncements(), react()],
  build: { outDir: '../../dist/guide-preview', emptyOutDir: true },
});
