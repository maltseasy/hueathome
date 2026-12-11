import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/** The page is built from web/ into dist/, which the server serves. `npm run dev` proxies the API to it. */
export default defineConfig({
  root: 'web',
  plugins: [react()],
  build: { outDir: '../dist', emptyOutDir: true },
  server: { proxy: { '/api/': { target: 'http://localhost:8787', changeOrigin: false } } },
});
