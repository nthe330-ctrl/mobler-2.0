import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { defineConfig, loadEnv } from 'vite';

// SHOP APP — independent Vite app, talks to the shared Mobler backend over /api
export default defineConfig(({ mode, command }) => {
  const env = loadEnv(mode, path.resolve(__dirname, '../..'), '');
  const apiTarget = env.API_PROXY_TARGET || 'http://localhost:3000';
  return {
    /**
     * The built app is served under /shop, so its asset URLs have to start there.
     *
     * Without this, Vite writes absolute paths like `/assets/index-xxxx.js`. The backend
     * mounts this app at `/shop` (see the `mounts` table in backend/server.ts), so that URL
     * does not resolve to the real file; it falls through to the customer app's SPA
     * fallback and comes back as index.html with `content-type: text/html`. The browser
     * then executes nothing and the dashboard renders a blank page — observed again right
     * after a rebuild on 07/11, with the 1,186,252-byte bundle on disk being served as a
     * 1,203-byte HTML document.
     *
     * Only for `build`: the dev server serves this app at its own root on port 5174, and
     * forcing /shop/ there would break `npm run dev:shop`.
     */
    base: command === 'build' ? '/shop/' : '/',
    root: __dirname,
    envDir: path.resolve(__dirname, '../..'),
    define: {
      'process.env.GOOGLE_MAPS_PLATFORM_KEY': JSON.stringify(env.GOOGLE_MAPS_PLATFORM_KEY || ''),
    },
    plugins: [react(), tailwindcss()],
    // One shared node_modules at the repo root: make sure every file (including ../../shared)
    // resolves the same React instance.
    cacheDir: path.resolve(__dirname, '../../node_modules/.vite-shop'),
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@shared': path.resolve(__dirname, '../../shared'),
      },
    },
    server: {
      port: 5174,
      strictPort: true,
      host: '0.0.0.0',
      hmr: process.env.DISABLE_HMR !== 'true',
      proxy: {
        '/api': { target: apiTarget, changeOrigin: true },
      },
    },
    preview: {
      port: 5174,
      proxy: {
        '/api': { target: apiTarget, changeOrigin: true },
      },
    },
    build: {
      outDir: path.resolve(__dirname, 'dist'),
      emptyOutDir: true,
    },
  };
});
