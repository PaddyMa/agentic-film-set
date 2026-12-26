import { defineConfig } from 'vite';
import path from 'node:path';
import react from '@vitejs/plugin-react';

export default defineConfig({
  root: path.join(import.meta.dirname, 'web'),
  // Beside the code, not in node_modules: two copies of Film Set may share that folder.
  cacheDir: path.join(import.meta.dirname, '.vite'),
  base: './',
  plugins: [react()],
  build: { outDir: '../dist', emptyOutDir: true },
});
