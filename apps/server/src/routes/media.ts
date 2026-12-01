import { seedFromString, type MediaQuality } from '@webpulse/core';
import { Router } from 'express';
import { z } from 'zod';
import { HttpError } from '../lib/http.js';
import { encodePng } from '../lib/png.js';

export const MEDIA_ITEMS = [
  { id: 'aurora', title: 'Aurora', hue: [40, 200, 160] },
  { id: 'dunes', title: 'Dunes', hue: [220, 150, 80] },
  { id: 'harbour', title: 'Harbour', hue: [50, 110, 200] },
  { id: 'canopy', title: 'Canopy', hue: [60, 170, 90] },
] as const;

/** Resolution per quality: more pixels cost more bytes on the wire. */
const VARIANTS: Record<MediaQuality, { width: number; height: number }> = {
  high: { width: 1280, height: 800 },
  med: { width: 640, height: 400 },
  low: { width: 240, height: 150 },
};

const cache = new Map<string, Buffer>();

/** Deterministic procedural landscape: gradient sky and layered ridges, seeded per item. */
function render(item: (typeof MEDIA_ITEMS)[number], quality: MediaQuality): Buffer {
  const key = `${item.id}:${quality}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const { width, height } = VARIANTS[quality];
  const phase = (seedFromString(item.id) % 1000) / 100;
  const px = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y++) {
    const v = y / height;
    for (let x = 0; x < width; x++) {
      const u = x / width;
      const ridge1 = 0.55 + 0.08 * Math.sin(u * 7 + phase) + 0.04 * Math.sin(u * 19 + phase * 2);
      const ridge2 = 0.72 + 0.06 * Math.sin(u * 11 + phase * 3);
      let shade: number;
      if (v < ridge1) shade = 0.35 + 0.65 * (1 - v / ridge1);
      else if (v < ridge2) shade = 0.25;
      else shade = 0.12 + 0.05 * Math.sin(u * 40 + v * 30);
      const i = (y * width + x) * 3;
      for (let c = 0; c < 3; c++) {
        px[i + c] = Math.min(255, Math.round(item.hue[c]! * shade + 30 * (1 - v)));
      }
    }
  }
  const png = encodePng(width, height, px);
  cache.set(key, png);
  return png;
}

const QualitySchema = z.enum(['high', 'med', 'low']).default('high');

export function mediaRoutes(): Router {
  const r = Router();

  r.get('/', (_req, res) => {
    res.json(
      MEDIA_ITEMS.map((item) => ({
        id: item.id,
        title: item.title,
        bytes: {
          high: render(item, 'high').length,
          med: render(item, 'med').length,
          low: render(item, 'low').length,
        },
      })),
    );
  });

  r.get('/:id', (req, res) => {
    const item = MEDIA_ITEMS.find((m) => m.id === req.params.id);
    if (!item) throw new HttpError(404, 'unknown media id');
    const quality = QualitySchema.parse(req.query.q);
    const png = render(item, quality);
    res
      .status(200)
      .type('image/png')
      .set('Cache-Control', 'public, max-age=86400, immutable')
      .set('X-WebPulse-Media-Quality', quality)
      .set('X-WebPulse-Media-Bytes', String(png.length))
      .send(png);
  });

  return r;
}
