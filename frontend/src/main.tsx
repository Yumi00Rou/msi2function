import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';
import { store } from './store/store';

// Dev builds only (vite dev / wails dev): lets UI tests drive the store.
if (import.meta.env.DEV) (window as unknown as { __store: typeof store }).__store = store;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
