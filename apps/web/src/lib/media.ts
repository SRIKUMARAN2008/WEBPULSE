import type { MediaQuality } from '@webpulse/core';
import { transport } from './context';
import { getMeta, openWebPulseDb, setMeta, type MediaIndexItem } from './db';
import { RequestError } from './transport';

/** Media list, cached in IndexedDB so the gallery knows its items offline. */
export async function loadMediaIndex(): Promise<MediaIndexItem[]> {
  const db = await openWebPulseDb();
  try {
    const items = await transport.json<MediaIndexItem[]>('/api/media', {
      priority: 'normal',
      essential: true,
      timeoutMs: 5000,
    });
    await setMeta(db, 'mediaIndex', items);
    return items;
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
