import type { MediaQuality } from '@webpulse/core';
import { logEvent } from '../stores/app';
import { formatBytes, transport } from './context';
import { loadMediaIndex, mediaUrls } from './media';
import { syncTick } from './sync';

/** Lazy route modules: importing them loads (or confirms cached) their code chunks. */
const ROUTE_CHUNKS: (() => Promise<unknown>)[] = [
  () => import('../pages/Workspace'),
  () => import('../pages/SimLab'),
  () => import('../pages/SyncCenter'),
  () => import('../pages/Analytics'),
  () => import('../pages/Benchmark'),
  () => import('../pages/Settings'),
  // Loaded lazily inside several pages, so it is a chunk of its own.
  () => import('../components/event-list-animated'),
];

let routeCodeWarmed = false;
/**
 * Loads every page's code once, shortly after start-up. The service worker precaches the same
 * files, but it only controls the page after it activates; until then a page opened offline would
 * fail to load. Once imported, a module needs no network again for the life of the tab.
 */
export function warmRouteCode(): void {
  if (routeCodeWarmed) return;
  routeCodeWarmed = true;
  void Promise.allSettled(ROUTE_CHUNKS.map((load) => load()));
}

let running = false;
let lastWarmAt = 0;
/** Caches stay warm for a while; don't re-download when the policy flickers. */
const WARM_COOLDOWN_MS = 30_000;

/**
 * Warms caches before the network degrades: route chunks, the latest workspace data, and the
 * media variants the degraded modes will want. Requests go through the transport (measured,
 * simulated) and the service worker (which caches them).
 */
export async function warmCaches(reason: string): Promise<void> {
  if (running || Date.now() - lastWarmAt < WARM_COOLDOWN_MS) return;
  running = true;
  lastWarmAt = Date.now();
  const started = performance.now();
  let resources = 0;
  let bytes = 0;
  try {
    // Everything starts at once: the point is to finish before the network gets worse. The
    // requests count as essential because the decision to warm was made under a healthier policy.
    const media = loadMediaIndex(true).then((items) =>
      Promise.allSettled(
        mediaUrls(items, ['med', 'low'] satisfies MediaQuality[]).map(async (url) => {
          const res = await transport.fetch(url, {
            priority: 'normal',
            essential: true,
            auth: false,
            timeoutMs: 10_000,
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return (await res.arrayBuffer()).byteLength;
        }),
      ),
    );
    const chunks = Promise.allSettled(ROUTE_CHUNKS.map((load) => load()));
    const data = syncTick(true).then(
      () => true,
      () => false,
    );

    for (const r of await media) {
      if (r.status === 'fulfilled') {
        resources++;
        bytes += r.value;
      }
    }
    resources += (await chunks).filter((c) => c.status === 'fulfilled').length;
    if (await data) resources++;
    logEvent(
      'prefetch',
      `Prefetched ${resources} resources (${formatBytes(bytes)} media) in ${Math.round(
        performance.now() - started,
      )} ms: ${reason}`,
    );
  } finally {
    running = false;
  }
}
