import type { CacheStrategy } from '@webpulse/core';
import { registerSW } from 'virtual:pwa-register';
import { logEvent, useApp } from '../stores/app';

let currentStrategy: CacheStrategy = 'stale-while-revalidate';
let updateSW: ((reload?: boolean) => Promise<void>) | null = null;

export function registerServiceWorker(): void {
  if (!('serviceWorker' in navigator)) {
    logEvent(
      'warning',
      'Service workers unsupported: offline reload is unavailable in this browser',
    );
    return;
  }
  updateSW = registerSW({
    onNeedRefresh() {
      useApp.setState({ updateAvailable: true });
    },
    onOfflineReady() {
      useApp.setState({ offlineReady: true });
      logEvent('info', 'App shell cached: WebPulse now reloads with no network');
    },
    onRegisterError(error: unknown) {
      logEvent('warning', `Service worker registration failed: ${String(error)}`);
    },
  });
  // A restarted worker forgets the strategy, so re-send it whenever a worker takes control.
  navigator.serviceWorker.addEventListener('controllerchange', () => sendStrategy(currentStrategy));
  navigator.serviceWorker.ready
    .then(() => {
      sendStrategy(currentStrategy);
      // A worker that is already active has finished precaching the app shell.
      useApp.setState({ offlineReady: true });
    })
    .catch(() => undefined);
}

function sendStrategy(strategy: CacheStrategy): void {
  navigator.serviceWorker?.controller?.postMessage({ type: 'SET_STRATEGY', strategy });
}

/** Caching adaptation: tells the service worker which runtime strategy to use for media. */
export function setCacheStrategy(strategy: CacheStrategy): void {
  if (strategy === currentStrategy) return;
  currentStrategy = strategy;
  sendStrategy(strategy);
}

/** Activates a waiting service worker version (only on the user's request). */
export async function applyUpdate(): Promise<void> {
  await updateSW?.(true);
}
