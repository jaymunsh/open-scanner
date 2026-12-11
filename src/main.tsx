import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import Receive from './Receive';
import './styles.css';
// 서비스 워커 등록과 새 버전 알림 (받기 페이지에서는 알림을 띄우지 않는다: 연결이 끊기지 않게, 다음에 열 때 새 버전이 적용된다)
import './update';

// /receive는 PC 브라우저에서 여는 받기 페이지 (같은 앱 주소, 카메라 안 씀)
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
