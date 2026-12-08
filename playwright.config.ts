import { defineConfig } from '@playwright/test';
import { DEV, PORT, PREVIEW } from './tests/helpers';

// izi-filter와 같은 방식: Chromium 가상 카메라로 확인한다. 실제 iPhone 동작은 보장하지 않는다.
export default defineConfig({
  testDir: './tests',
  workers: 1,
  timeout: 60_000,
  use: {
    viewport: { width: 390, height: 844 },
    permissions: ['camera'],
    // 첫 실행 안내는 본 것으로 둔다 (안내 화면 자체는 tests/ui.spec.ts에서 확인)
    storageState: {
      cookies: [],
      origins: [DEV, PREVIEW].map((origin) => ({ origin, localStorage: [{ name: 'os-onboarded', value: '1' }] })),
    },
    launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
  },
  webServer: [
    { command: `npm run dev -- --host 127.0.0.1 --port ${PORT} --strictPort`, url: DEV },
    { command: `npm run build && npm run preview -- --host 127.0.0.1 --port ${PORT + 1} --strictPort`, url: PREVIEW },
  ],
});
