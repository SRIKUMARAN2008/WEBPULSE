import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const API_TARGET = process.env.WEBPULSE_API ?? 'http://localhost:8787';

export default defineConfig({
  resolve: {
    // shadcn-style `@/components/ui/...` imports.
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      registerType: 'prompt',
      injectRegister: false,
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,svg,woff2}'],
        // The landing page's animation code (GSAP, Lenis, Motion: ~80 KB gzipped) is for a page
        // most app users never open. Precaching it would make every install download it, so the
        // service worker caches it only when /welcome is visited (see sw.ts).
        globIgnores: ['**/Landing-*.js'],
      },
      manifest: {
        name: 'WebPulse',
        short_name: 'WebPulse',
        description: 'Predictive, network-aware workspace',
        theme_color: '#0b1220',
        background_color: '#0b1220',
        display: 'standalone',
        start_url: '/',
        icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
      },
      devOptions: { enabled: true, type: 'module' },
    }),
  ],
  server: {
    port: 5173,
    proxy: { '/api': { target: API_TARGET, changeOrigin: false } },
  },
  preview: {
    port: 4173,
    proxy: { '/api': { target: API_TARGET, changeOrigin: false } },
  },
  build: { sourcemap: true },
});
