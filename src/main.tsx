import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import Receive from './Receive';
import './styles.css';

// /receive는 PC 브라우저에서 여는 받기 페이지 (같은 앱 주소, 카메라 안 씀)
const receive = location.pathname.replace(/\/+$/, '') === '/receive';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {receive ? <Receive /> : <App />}
  </StrictMode>,
);
