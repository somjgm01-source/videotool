import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import AppShell from '@/components/AppShell';
import '@/index.css';
import { setDesktopIcon } from './desktopIcon';

void setDesktopIcon();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppShell userId="local" />
  </StrictMode>,
);
