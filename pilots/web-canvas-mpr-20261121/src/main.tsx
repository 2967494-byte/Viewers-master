import React from 'react';
import { createRoot } from 'react-dom/client';
import CpuViewer from './cpu/CpuViewer';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <CpuViewer />
  </React.StrictMode>
);
