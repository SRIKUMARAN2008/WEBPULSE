import { Component, lazy, StrictMode, Suspense, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes, useLocation } from 'react-router';
import { IntroGate } from './components/IntroGate';
import { Shell } from './components/Shell';
import { LoaderSpinner } from './components/ui/loaders-spinner';
import './index.css';
import './motion-fx.css';
import { startRuntime } from './lib/runtime';
import { installSoundEffects } from './lib/sound';
import { registerServiceWorker } from './lib/sw-client';
import Overview from './pages/Overview';
import { warmRouteCode } from './lib/prefetch';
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
        <h1 className="display mt-2 text-4xl font-medium">Page not found.</h1>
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

/**
 * Catches a page whose code failed to load (typically: opened offline before the app finished
 * caching) and offers a retry, instead of leaving a blank screen. Keyed by path, so navigating
 * to another page clears it.
 */
class PageErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch(error: unknown) {
    logEvent(
      'warning',
      `A page failed to load: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="grid min-h-[50vh] place-items-center text-center" role="alert">
        <div>
          <h1 className="display text-3xl font-medium">This page couldn&apos;t load.</h1>
          <p className="mx-auto mt-2 max-w-[44ch] text-sm text-muted">
            Its code isn&apos;t on this device yet, and the network is unavailable. Your data is
            safe; try again once you&apos;re back online.
          </p>
          <button className="btn mt-5" onClick={() => location.reload()}>
            Try again
          </button>
        </div>
      </div>
    );
  }
}

function Pages({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  return <PageErrorBoundary key={pathname}>{children}</PageErrorBoundary>;
}

registerServiceWorker();
installSoundEffects();
startTour();
startRuntime().catch((err: unknown) => {
  logEvent('warning', `Startup failed: ${err instanceof Error ? err.message : String(err)}`);
});
// Once the first page is up, fetch the rest of the app's code in the background.
addEventListener('load', () => setTimeout(warmRouteCode, 1500), { once: true });

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <IntroGate />
    <BrowserRouter>
      <Routes>
        {/* The landing page stands outside the dashboard shell. */}
        <Route
          path="/welcome"
          element={
            <PageErrorBoundary>
              <Suspense fallback={null}>
                <Landing />
              </Suspense>
            </PageErrorBoundary>
          }
        />
        <Route
          path="*"
          element={
            <Shell>
              <Pages>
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
              </Pages>
            </Shell>
          }
        />
      </Routes>
    </BrowserRouter>
  </StrictMode>,
);
