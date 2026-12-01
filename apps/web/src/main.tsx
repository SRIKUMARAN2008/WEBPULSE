import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router';
import { Shell } from './components/Shell';
import './index.css';
import { startRuntime } from './lib/runtime';
import { registerServiceWorker } from './lib/sw-client';
import Overview from './pages/Overview';
import { logEvent } from './stores/app';

const Workspace = lazy(() => import('./pages/Workspace'));
const SimLab = lazy(() => import('./pages/SimLab'));

function NotFound() {
  return <p className="text-muted">Page not found.</p>;
}

registerServiceWorker();
startRuntime().catch((err: unknown) => {
  logEvent('warning', `Startup failed: ${err instanceof Error ? err.message : String(err)}`);
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <Shell>
        <Suspense fallback={<p className="text-muted">Loading…</p>}>
          <Routes>
            <Route path="/" element={<Overview />} />
            <Route path="/workspace" element={<Workspace />} />
            <Route path="/sim" element={<SimLab />} />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </Suspense>
      </Shell>
    </BrowserRouter>
  </StrictMode>,
);
