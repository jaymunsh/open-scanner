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
  } catch { return process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? 'dev'; } // Vercel 빌드에는 .git이 없다
})();

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify(version) },
  server: { allowedHosts },
  preview: { allowedHosts },
  worker: { format: 'es' },
  // onnxruntime-web은 wasm을 import.meta.url 기준으로 찾으므로 미리 묶지 않는다
  optimizeDeps: { exclude: ['onnxruntime-web'] },
  build: {
    rollupOptions: { input: { main: 'index.html', lab: 'lab.html' } },
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'prompt', // 새 버전은 알림의 '업데이트'를 눌렀을 때만 바꾼다 (src/update.ts)
      injectRegister: false, // 등록은 src/update.ts가 한다
      includeAssets: ['icons/*.png', 'icons/favicon.svg'],
      workbox: {
        // OpenCV.js(약 10MB), ONNX Runtime wasm(약 12MB), AI 모델(4.7MB)은 설치 때 받지 않고, 처음 쓸 때 받아 캐시한다.
        globIgnores: ['wasm/**', 'models/**', '**/*.wasm', 'lab.html'],
        runtimeCaching: [
          {
            urlPattern: /\/(wasm\/.*|models\/.*|assets\/.*\.wasm)$/i,
            handler: 'CacheFirst',
            options: { cacheName: 'os-wasm', expiration: { maxEntries: 8 } },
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
