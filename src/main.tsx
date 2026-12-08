import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import Receive from './Receive';
import './styles.css';

// /receive는 PC 브라우저에서 여는 받기 페이지 (같은 앱 주소, 카메라 안 씀)
// 새 서비스 워커가 자리를 잡으면(skipWaiting + clientsClaim) 새 버전으로 바로 다시 연다.
// 처음 설치할 때(기존 제어자 없음)는 다시 열지 않는다.
if (navigator.serviceWorker?.controller) {
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloaded) { reloaded = true; location.reload(); } });
}
// 홈 화면 앱은 백그라운드에서 돌아올 때 새로 열리지 않아 새 버전 확인이 안 된다: 돌아올 때마다 확인한다.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') navigator.serviceWorker?.getRegistration().then((r) => r?.update()).catch(() => {});
});

const receive = location.pathname.replace(/\/+$/, '') === '/receive';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {receive ? <Receive /> : <App />}
  </StrictMode>,
);
