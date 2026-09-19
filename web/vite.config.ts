import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
export default defineConfig({
  plugins: [vue()],
  base: '/',
  // fonts are always separate files: the CSP allows font-src 'self' only (no data: URIs)
  build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 600, assetsInlineLimit: (file: string) => (/\.(woff2?|ttf)$/.test(file) ? false : undefined) },
  server: { proxy: { '/api': 'http://localhost:3000', '/media': 'http://localhost:3000', '/health': 'http://localhost:3000' } },
});
