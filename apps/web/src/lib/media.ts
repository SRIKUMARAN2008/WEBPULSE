import type { MediaQuality } from '@webpulse/core';
import { transport } from './context';
import { getMeta, openWebPulseDb, setMeta, type MediaIndexItem } from './db';
import { RequestError } from './transport';

async function fetchMediaIndex(background: boolean): Promise<MediaIndexItem[]> {
  const db = await openWebPulseDb();
  const items = await transport.json<MediaIndexItem[]>('/api/media', {
    // With a copy on the device, refreshing the list can wait: queue it until the policy allows
    // background requests. Without one the gallery has nothing to show, so it is essential.
    ...(background
      ? { priority: 'background', whenDeferred: 'queue' }
      : { priority: 'normal', essential: true }),
    timeoutMs: 5000,
  });
  await setMeta(db, 'mediaIndex', items);
  return items;
}

/**
 * Media list, kept in IndexedDB so the gallery knows its items offline. `fresh` (cache warm-up)
 * always asks the server; otherwise a stored copy is returned at once and the refresh is a
 * queued background request.
 */
export async function loadMediaIndex(fresh = false): Promise<MediaIndexItem[]> {
  const db = await openWebPulseDb();
  const stored = fresh ? undefined : await getMeta(db, 'mediaIndex');
  if (stored) {
    fetchMediaIndex(true).catch(() => undefined); // the stored copy stands if this fails
    return stored;
  }
  try {
    return await fetchMediaIndex(false);
  } catch {
    return (await getMeta(db, 'mediaIndex')) ?? [];
  }
}

export interface LoadedImage {
  url: string;
  bytes: number;
  quality: MediaQuality;
}

/**
 * Fetches one variant through the transport (so it is measured and simulated) and the service
 * worker (so it is cached with the current strategy). Returns an object URL.
 */
export async function loadImage(id: string, quality: MediaQuality): Promise<LoadedImage> {
  const res = await transport.fetch(`/api/media/${id}?q=${quality}`, {
    priority: 'normal',
    // Low-quality variants are tiny, so they may load even when only essentials are allowed.
    essential: quality === 'low',
    auth: false,
    timeoutMs: 15_000,
  });
  if (!res.ok) throw new RequestError('http', `media ${id} failed`, res.status);
  const blob = await res.blob();
  return { url: URL.createObjectURL(blob), bytes: blob.size, quality };
}

export function mediaUrls(items: MediaIndexItem[], qualities: MediaQuality[]): string[] {
  return items.flatMap((m) => qualities.map((q) => `/api/media/${m.id}?q=${q}`));
}
