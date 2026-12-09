import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/inter';
import './index.css';
import App from './App.tsx';
import { applyTheme, readStoredTheme } from './lib/theme';

// Before the first render, so a saved light theme never flashes dark.
applyTheme(readStoredTheme(), false);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
