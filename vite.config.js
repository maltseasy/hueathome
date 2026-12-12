import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/** The page is built from web/ into dist/, which the server serves. `npm run dev` proxies the API to the
 *  server on 8787, or to the one in API (`API=http://127.0.0.1:8788 npm run dev` for the demo on fakes). */
export default defineConfig({
  root: 'web',
  plugins: [react()],
  build: { outDir: '../dist', emptyOutDir: true },
  server: { proxy: { '/api/': { target: process.env.API ?? 'http://localhost:8787', changeOrigin: false } } },
});
