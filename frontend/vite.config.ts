import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Wails serves the built files from frontend/dist; relative base keeps asset paths working there.
export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  server: { port: 5178, strictPort: true },
  preview: { port: 5178, strictPort: true },
  build: { outDir: 'dist', emptyOutDir: true, target: 'safari16' },
});
