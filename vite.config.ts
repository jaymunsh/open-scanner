import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

// 폰 테스트용 Cloudflare 임시 터널 주소를 dev/preview 둘 다 허용한다.
const allowedHosts = ['.trycloudflare.com'];

export default defineConfig({
  server: { allowedHosts },
  preview: { allowedHosts },
  worker: { format: 'es' },
  build: {
    rollupOptions: { input: { main: 'index.html', lab: 'lab.html' } },
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icons/*.png'],
      workbox: {
        // OpenCV.js(약 10MB)는 설치 때 받지 않고, 처음 쓸 때 받아 캐시한다.
        globIgnores: ['wasm/**', 'lab.html'],
        runtimeCaching: [
          {
            urlPattern: /\/wasm\/.*/i,
            handler: 'CacheFirst',
            options: { cacheName: 'os-wasm', expiration: { maxEntries: 4 } },
          },
        ],
      },
      manifest: {
        name: 'Open Scanner',
        short_name: 'Open Scanner',
        description: '문서·책 스캔 PDF PWA',
        lang: 'ko',
        theme_color: '#000000',
        background_color: '#000000',
        display: 'standalone',
        orientation: 'portrait',
        start_url: '.',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
});
