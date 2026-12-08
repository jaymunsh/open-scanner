import react from '@vitejs/plugin-react';
import { execSync } from 'node:child_process';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

// 폰 테스트용 Cloudflare 임시 터널 주소를 dev/preview 둘 다 허용한다.
const allowedHosts = ['.trycloudflare.com'];

// 화면 구석에 보이는 버전: 커밋 짧은 해시 (아직 커밋 안 된 변경이 있으면 +)
const version = (() => {
  try {
    const hash = execSync('git rev-parse --short HEAD').toString().trim();
    return execSync('git status --porcelain --untracked-files=no').toString().trim() ? `${hash}+` : hash;
  } catch { return 'dev'; }
})();

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(version) },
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
      includeAssets: ['icons/*.png', 'icons/favicon.svg'],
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
        description: '문서·책을 찍어 반듯하게 펴고 PDF로 만드는 스캐너',
        lang: 'ko',
        theme_color: '#0c0d0f',
        background_color: '#0c0d0f',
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
