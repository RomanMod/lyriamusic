import { defineConfig } from 'vite';

export default defineConfig({
  base: '/lyriamusic/',
  define: {
    __APP_VERSION__: JSON.stringify('0.7.1-diag.1'),
    __BUILD_DATE__: JSON.stringify(new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC'),
  },
  server: {
    host: '0.0.0.0',
    port: 3000,
    allowedHosts: true,
    hmr: false,
  },
  preview: {
    host: '0.0.0.0',
    port: 3000,
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
});