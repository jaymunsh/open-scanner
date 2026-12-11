// 새 버전 알림: 서비스 워커는 'prompt' 방식이라 새 버전을 받아도 기다리기만 한다.
// 화면이 쉬고 있을 때 알림을 띄우고, 사용자가 '업데이트'를 눌렀을 때만 바꾸고 새로 고친다 (App.tsx의 UpdateBar).
// 누르지 않으면 앱을 완전히 닫았다 다시 열 때 새 버전이 적용된다.
import { useSyncExternalStore } from 'react';
import { registerSW } from 'virtual:pwa-register';

let waiting = false;
const listeners = new Set<() => void>();

const apply = registerSW({
  onNeedRefresh() {
    waiting = true;
    listeners.forEach((f) => f());
  },
});

/** 새 버전이 기다리는 중인가 */
export const useUpdateWaiting = () => useSyncExternalStore(
  (f) => { listeners.add(f); return () => { listeners.delete(f); }; },
  () => waiting,
);

/** 기다리는 새 버전으로 바꾸고 새로 고친다 */
export const applyUpdate = () => apply(true);
