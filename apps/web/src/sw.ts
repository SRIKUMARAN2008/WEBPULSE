/// <reference lib="webworker" />
import {
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
} from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { ExpirationPlugin } from 'workbox-expiration';
import { CacheFirst, StaleWhileRevalidate } from 'workbox-strategies';

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: (string | { url: string; revision: string | null })[];
};

// App shell: every built asset is precached with a revision, so the app reloads offline and an
// update replaces old files instead of mixing versions.
cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);
registerRoute(
  new NavigationRoute(createHandlerBoundToURL('/index.html'), { denylist: [/^\/api\//] }),
);

// Caching adaptation for media: stale-while-revalidate when healthy, cache-first when degraded.
// Authenticated API data is never cached here; the app keeps it in IndexedDB instead.
type Strategy = 'stale-while-revalidate' | 'cache-first';
let strategy: Strategy = 'stale-while-revalidate';
const MEDIA_CACHE = 'webpulse-media-v1';
/**
 * Marks responses served from the cache so the page's network monitor doesn't count a cache hit
 * as evidence that the network works.
 */
const markCacheHits = {
  cachedResponseWillBeUsed: async ({ cachedResponse }: { cachedResponse?: Response }) => {
    if (!cachedResponse) return cachedResponse;
    const headers = new Headers(cachedResponse.headers);
    headers.set('X-WebPulse-Cache', 'hit');
    return new Response(await cachedResponse.blob(), {
      status: cachedResponse.status,
      statusText: cachedResponse.statusText,
      headers,
    });
  },
};
const swr = new StaleWhileRevalidate({ cacheName: MEDIA_CACHE, plugins: [markCacheHits] });
const cacheFirst = new CacheFirst({ cacheName: MEDIA_CACHE, plugins: [markCacheHits] });

registerRoute(
  ({ url, request }) =>
    request.method === 'GET' &&
    url.origin === self.location.origin &&
    /^\/api\/media\/[^/]+$/.test(url.pathname),
  (options) => (strategy === 'cache-first' ? cacheFirst : swr).handle(options),
);

// Landing-page photos: not precached (they're ~0.7 MB and only one page uses them), but kept once
// seen, so the page still looks right on an offline visit. Their file names never change.
registerRoute(
  ({ url, request }) =>
    request.method === 'GET' &&
    url.origin === self.location.origin &&
    url.pathname.startsWith('/stream/'),
  new CacheFirst({ cacheName: 'webpulse-stream-v1' }),
);

// Landing-page code: left out of the precache (see vite.config.ts) so installing the app doesn't
// download the landing page's animation libraries. Kept once fetched, so /welcome reopens offline
// after one online visit. File names carry a content hash, so a cached copy is never stale; the
// expiration keeps only the newest few versions.
registerRoute(
  ({ url, request }) =>
    request.method === 'GET' &&
    url.origin === self.location.origin &&
    /^\/assets\/Landing-[\w-]+\.js$/.test(url.pathname),
  new CacheFirst({
    cacheName: 'webpulse-landing-v1',
    plugins: [new ExpirationPlugin({ maxEntries: 3 })],
  }),
);

self.addEventListener('message', (event: ExtendableMessageEvent) => {
  const data = event.data as { type?: string; strategy?: Strategy } | null;
  if (data?.type === 'SET_STRATEGY' && data.strategy) {
    strategy = data.strategy;
  } else if (data?.type === 'SKIP_WAITING') {
    // Only sent after the user accepts the update prompt.
    void self.skipWaiting();
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});
