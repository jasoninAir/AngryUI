import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/**
 * `boot.js` lives in `public/` and is referenced by a plain <script> tag, so
 * it never gets a content hash — the browser would keep the first copy it
 * ever downloaded. Give it a per-build query string so every deploy reaches
 * the phones that already installed the PWA.
 */
function bootVersion(): Plugin {
  return {
    name: 'boot-version',
    transformIndexHtml(html) {
      const stamp = Date.now().toString(36);
      return html.replace('/boot.js', `/boot.js?v=${stamp}`);
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), bootVersion()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8787',
      },
      '/ws': {
        target: 'ws://127.0.0.1:8787',
        ws: true,
      },
    },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
