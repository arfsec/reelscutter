import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

import {isCapacitorNative} from './utils/apiBase';

if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  const isNative = isCapacitorNative();
  if (import.meta.env.DEV || isNative) {
    void navigator.serviceWorker
      .getRegistrations()
      .then((registrations) => {
        for (const reg of registrations) {
          const scriptUrl =
            reg.active?.scriptURL || reg.installing?.scriptURL || reg.waiting?.scriptURL || '';
          if (isNative || scriptUrl.includes('dev-sw')) {
            void reg.unregister();
          }
        }
      })
      .catch(() => {
        // ignore
      });
  } else {
    window.addEventListener('load', () => {
      void navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
        // ignore unsupported browser SW registration errors
      });
    });
  }
}

createRoot(document.getElementById('root')!).render(<App />);
