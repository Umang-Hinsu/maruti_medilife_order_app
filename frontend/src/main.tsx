import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router/dom';
import { AppProviders } from '@/app/providers/app-providers';
import { router } from '@/app/router/router';
import { watchPwaInstallation } from '@/lib/pwa/install';
import { registerPwa } from '@/lib/pwa/update';
import '@/styles/base.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing application root.');

if (import.meta.env.PROD) watchPwaInstallation();
void registerPwa();

createRoot(root).render(
  <StrictMode>
    <AppProviders>
      <RouterProvider router={router} />
    </AppProviders>
  </StrictMode>,
);
