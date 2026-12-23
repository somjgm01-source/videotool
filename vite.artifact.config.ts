import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';

const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));

// Artifacts only serve known file types, and .tflite is not one of them.
function modelAsText(): Plugin {
  return {
    name: 'model-as-text',
    closeBundle() {
      const model = path('./dist-artifact/models/efficientdet_lite0');
      writeFileSync(`${model}.txt`, readFileSync(`${model}.tflite`).toString('base64'));
      rmSync(`${model}.tflite`);
    },
  };
}

// Builds the app as a claude.ai artifact: same screens, with storage and downloads from src/artifact instead of Supabase.
export default defineConfig({
  root: path('./artifact'),
  base: './',
  publicDir: path('./public'),
  plugins: [react(), modelAsText()],
  resolve: {
    alias: [
      { find: /^@\/lib\/(clips|detectionModel|projects|saveFile)$/, replacement: path('./src/artifact/$1') },
      { find: '@', replacement: path('./src') },
    ],
  },
  build: { outDir: path('./dist-artifact'), emptyOutDir: true },
});
