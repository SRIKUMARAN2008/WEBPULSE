import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router';
import { IntroGate } from './components/IntroGate';
import { Shell } from './components/Shell';
import { LoaderSpinner } from './components/ui/loaders-spinner';
import './index.css';
import './motion-fx.css';
import { startRuntime } from './lib/runtime';
import { installSoundEffects } from './lib/sound';
import { registerServiceWorker } from './lib/sw-client';
import Overview from './pages/Overview';
import './lib/settings';
import { startTour } from './lib/tour';
import { logEvent } from './stores/app';

const Workspace = lazy(() => import('./pages/Workspace'));
const SimLab = lazy(() => import('./pages/SimLab'));
const SyncCenter = lazy(() => import('./pages/SyncCenter'));
const Analytics = lazy(() => import('./pages/Analytics'));
const Benchmark = lazy(() => import('./pages/Benchmark'));
const Settings = lazy(() => import('./pages/Settings'));
const Landing = lazy(() => import('./pages/Landing'));

function NotFound() {
  return (
    <div className="grid min-h-[50vh] place-items-center text-center">
      <div>
        <p className="eyebrow">404 · no signal</p>
        <h1 className="display mt-2 text-4xl font-semibold">Page not found.</h1>
        <p className="mt-2 text-sm text-muted">This route doesn&apos;t exist.</p>
        <a href="/" className="btn mt-5">
          Back to overview
        </a>
      </div>
    </div>
  );
}

function Loading() {
  return (
    <div className="grid min-h-[50vh] place-items-center" aria-busy="true">
      <div className="flex flex-col items-center gap-3 text-faint">
        <LoaderSpinner size={36} borderWidth={3} className="text-accent" />
        <span className="font-mono text-xs">Loading…</span>
      </div>
    </div>
  );
}

registerServiceWorker();
installSoundEffects();
startTour();
startRuntime().catch((err: unknown) => {
  logEvent('warning', `Startup failed: ${err instanceof Error ? err.message : String(err)}`);
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <IntroGate />
    <BrowserRouter>
      <Routes>
        {/* The landing page stands outside the dashboard shell. */}
        <Route
          path="/welcome"
          element={
            <Suspense fallback={null}>
              <Landing />
            </Suspense>
          }
        />
        <Route
          path="*"
          element={
            <Shell>
              <Suspense fallback={<Loading />}>
                <Routes>
                  <Route path="/" element={<Overview />} />
                  <Route path="/workspace" element={<Workspace />} />
                  <Route path="/analytics" element={<Analytics />} />
                  <Route path="/sim" element={<SimLab />} />
                  <Route path="/sync" element={<SyncCenter />} />
                  <Route path="/benchmark" element={<Benchmark />} />
                  <Route path="/settings" element={<Settings />} />
                  <Route path="*" element={<NotFound />} />
                </Routes>
              </Suspense>
            </Shell>
          }
        />
      </Routes>
    </BrowserRouter>
  </StrictMode>,
);
