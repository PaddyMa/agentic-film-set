import { defineConfig } from 'vite';
import path from 'node:path';
import react from '@vitejs/plugin-react';

export default defineConfig({
  root: path.join(import.meta.dirname, 'web'),
  base: './',
  plugins: [react()],
  build: { outDir: '../dist', emptyOutDir: true },
});
