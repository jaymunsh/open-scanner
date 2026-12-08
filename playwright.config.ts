import { defineConfig } from '@playwright/test';

// izi-filter와 같은 방식: Chromium 가상 카메라로 확인한다. 실제 iPhone 동작은 보장하지 않는다.
export default defineConfig({
  testDir: './tests',
  workers: 1,
  timeout: 60_000,
  use: {
    viewport: { width: 390, height: 844 },
    permissions: ['camera'],
    launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
  },
  webServer: [
    { command: 'npm run dev -- --host 127.0.0.1 --port 5195 --strictPort', url: 'http://127.0.0.1:5195' },
    { command: 'npm run build && npm run preview -- --host 127.0.0.1 --port 5196 --strictPort', url: 'http://127.0.0.1:5196' },
  ],
});
