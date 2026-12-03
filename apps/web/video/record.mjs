// Records the demo walkthrough: drives the app in Chrome, captures frames over CDP and logs
// when each narration line starts. compose.mjs turns the frames + narration into an MP4.
// Usage: node record.mjs <base-url> <tts-dir> <work-dir>
import { chromium, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const [BASE = 'http://localhost:8811', TTS, WORK] = process.argv.slice(2);
const FRAMES = path.join(WORK, 'frames');
fs.rmSync(FRAMES, { recursive: true, force: true });
fs.mkdirSync(FRAMES, { recursive: true });

const CAPTIONS = {
  problem:
    'This is challenge SNH-WD-04: an app that sees degradation coming and changes how it works before it happens, without losing or duplicating a single write.',
  bench2:
    'So what does prediction actually add? The queue gives you safety; the forecast gives you efficiency. 1 failed sync request instead of 18, and 60% fewer bytes, because it went offline-first before the outage.',
  close:
    'And even with no network at all, it reloads with your work. 139 unit tests, 26 end-to-end tests, open source, and live at webpulse-eight.vercel.app.',
};
const LINES = JSON.parse(fs.readFileSync(new URL('./lines.json', import.meta.url), 'utf8'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const durations = {};
function duration(name) {
  if (!(name in durations)) {
    const out = execFileSync('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'csv=p=0',
      path.join(TTS, `${name}.wav`),
    ]);
    durations[name] = Number(String(out).trim());
  }
  return durations[name];
}

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await browser.newContext({
  viewport: { width: 1536, height: 864 },
  deviceScaleFactor: 1.25,
  colorScheme: 'dark',
});
await context.addInitScript(() => {
  const install = () => {
    if (document.getElementById('demo-cursor')) return;
    const c = document.createElement('div');
    c.id = 'demo-cursor';
    c.innerHTML =
      '<svg width="26" height="26" viewBox="0 0 24 24"><path d="M5 2.5l14 8.6-6.4 1.6-3.2 6.3z" fill="#fff" stroke="#111" stroke-width="1.4" stroke-linejoin="round"/></svg>';
    Object.assign(c.style, {
      position: 'fixed',
      left: '0',
      top: '0',
      zIndex: '2147483647',
      pointerEvents: 'none',
      transform: `translate(${window.__cx ?? -100}px, ${window.__cy ?? -100}px)`,
      filter: 'drop-shadow(0 1px 2px rgba(0,0,0,.6))',
    });
    document.documentElement.appendChild(c);
    addEventListener(
      'mousemove',
      (e) => {
        c.style.transform = `translate(${e.clientX - 4}px, ${e.clientY - 2}px)`;
      },
      true,
    );
    addEventListener(
      'mousedown',
      (e) => {
        const r = document.createElement('div');
        Object.assign(r.style, {
          position: 'fixed',
          left: `${e.clientX - 16}px`,
          top: `${e.clientY - 16}px`,
          width: '32px',
          height: '32px',
          borderRadius: '50%',
          border: '2px solid #34d399',
          zIndex: '2147483646',
          pointerEvents: 'none',
          transition: 'transform .45s ease-out, opacity .45s ease-out',
        });
        document.documentElement.appendChild(r);
        requestAnimationFrame(() => {
          r.style.transform = 'scale(1.9)';
          r.style.opacity = '0';
        });
        setTimeout(() => r.remove(), 600);
      },
      true,
    );
    const cap = document.createElement('div');
    cap.id = 'demo-caption';
    Object.assign(cap.style, {
      position: 'fixed',
      left: '50%',
      bottom: '22px',
      transform: 'translateX(-50%)',
      maxWidth: '980px',
      width: 'max-content',
      padding: '9px 18px',
      borderRadius: '10px',
      background: 'rgba(8,10,12,.86)',
      color: '#f4f4f5',
      border: '1px solid rgba(255,255,255,.12)',
      font: '500 17px/1.45 Inter, "Segoe UI", system-ui, sans-serif',
      textAlign: 'center',
      zIndex: '2147483645',
      pointerEvents: 'none',
      opacity: '0',
      transition: 'opacity .25s',
      boxShadow: '0 8px 30px rgba(0,0,0,.45)',
    });
    document.documentElement.appendChild(cap);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install);
  else install();
});
const page = await context.newPage();

// ---------- helpers ----------
let mouse = { x: 768, y: 432 };
const nav = (name) => page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name });
async function setCaption(text) {
  await page.evaluate((t) => {
    const cap = document.getElementById('demo-caption');
    if (!cap) return;
    if (t) cap.textContent = t;
    cap.style.opacity = t ? '1' : '0';
  }, text);
}
async function scrollTo(locator, block = 'center') {
  await locator.evaluate((e, b) => e.scrollIntoView({ behavior: 'smooth', block: b }), block);
  await sleep(900);
}
async function moveTo(locator) {
  const b = await locator.boundingBox();
  if (!b) throw new Error('no box');
  const x = b.x + b.width / 2;
  const y = b.y + b.height / 2;
  const dist = Math.hypot(x - mouse.x, y - mouse.y);
  await page.mouse.move(x, y, { steps: Math.max(12, Math.round(dist / 18)) });
  mouse = { x, y };
  await sleep(180);
}
async function click(locator, { scroll = true } = {}) {
  if (scroll) {
    const b = await locator.boundingBox();
    if (!b || b.y < 70 || b.y + b.height > 800) await scrollTo(locator);
  }
  await moveTo(locator);
  await page.mouse.down();
  await sleep(70);
  await page.mouse.up();
  await sleep(250);
}
async function type(locator, text) {
  await click(locator);
  await locator.pressSequentially(text, { delay: 55 });
}
async function goto(name) {
  await click(nav(name), { scroll: false });
  await page.evaluate(() => window.scrollTo(0, 0));
  await sleep(800);
}

// Narration: logs the start time so compose.mjs can place the audio clip; resolves at its end.
const cues = [];
// Dead waiting time (no narration) to drop from the final video: [start, end] in seconds.
const cuts = [];
let cutFrom = null;
const cutStart = () => (cutFrom = performance.now() / 1000);
const cutEnd = () => {
  cuts.push([cutFrom, performance.now() / 1000]);
  cutFrom = null;
};
async function say(name, captionKey = name.replace(/-\d+$/, '')) {
  const text = CAPTIONS[captionKey] ?? LINES[captionKey].replace('{n}', name.split('-')[1]);
  cues.push({ name, at: performance.now() / 1000 });
  await setCaption(text);
  await sleep(duration(name) * 1000 + 150);
  await setCaption('');
}

// ---------- pre-roll (not recorded) ----------
await page.goto(`${BASE}/`);
await page.evaluate(() =>
  localStorage.setItem('webpulse.tour', JSON.stringify({ done: {}, dismissed: true })),
);
await page.reload();
await expect(page.locator('header').getByText(/^(Healthy|Stable)$/)).toBeVisible({
  timeout: 30_000,
});
await page.waitForFunction(
  async () => {
    await navigator.serviceWorker.ready;
    return navigator.serviceWorker.controller !== null;
  },
  undefined,
  { timeout: 30_000 },
);
await page
  .getByRole('navigation', { name: 'Main' })
  .getByRole('link', { name: 'Workspace' })
  .click();
for (const t of ['Prepare the site visit', 'Review the field photos']) {
  const input = page.getByLabel('New task title');
  await input.fill(t);
  await input.press('Enter');
}
await page.getByRole('button', { name: /New note from template: Field report/ }).click();
await expect(page.getByText('synced').first()).toBeVisible({ timeout: 30_000 });
await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Sim Lab' }).click();
await expect(page.getByText('Not enough samples for a forecast yet')).toHaveCount(0, {
  timeout: 90_000,
});
await sleep(4000);
await page.mouse.move(mouse.x, mouse.y);

// ---------- recording ----------
const cdp = await context.newCDPSession(page);
const frames = [];
cdp.on('Page.screencastFrame', (f) => {
  const i = frames.length;
  frames.push(performance.now() / 1000);
  fs.writeFile(
    path.join(FRAMES, `f${String(i).padStart(6, '0')}.jpg`),
    Buffer.from(f.data, 'base64'),
    () => {},
  );
  cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }).catch(() => {});
});
await cdp.send('Page.startScreencast', {
  format: 'jpeg',
  quality: 92,
  maxWidth: 1920,
  maxHeight: 1080,
});
await sleep(1200);

// 1. Hook: run degrading-network, watch it switch before the outage.
const run = page.getByRole('button', { name: 'Run degrading-network' });
await click(run);
const T0 = performance.now();
const elapsedS = async () => {
  const txt = await page
    .getByRole('status')
    .filter({ hasText: 'Running degrading-network' })
    .innerText();
  return Number(/(\d+)\s*\/\s*70/.exec(txt)?.[1] ?? NaN);
};
const hook1 = say('hook1');
await sleep(4500);
await scrollTo(page.getByText('What WebPulse sees'), 'start');
await page.evaluate(() => window.scrollBy({ top: -90, behavior: 'smooth' }));
await moveTo(page.getByText('What WebPulse sees'));
await hook1;
await say('problem');
await expect(page.locator('header').getByText(/^(Critical|Offline)$/)).toBeVisible({
  timeout: 45_000,
});
const sw = performance.now();
// Server clock for the scenario: read the elapsed seconds from the scenario status (scrolled away, still in the DOM).
let el = await elapsedS().catch(() => NaN);
if (!Number.isFinite(el)) el = Math.round((sw - T0) / 1000);
const scenarioStart = sw - el * 1000;
const n = Math.min(30, Math.max(6, 40 - el));
console.log(`switched at ${el}s into the scenario; outage in ${n}s`);
await say(el < 30 ? `hook3-${n}` : `hook3x-${n}`);
await moveTo(page.getByText('Predictions & adaptations'));
await say('hook4');

// 2. Outage: keep working in Workspace.
await goto('Workspace');
while (performance.now() - scenarioStart < 41_000) await sleep(200);
const outage = say('outage');
await sleep(2200);
await type(page.getByLabel('New task title'), 'Call the site office');
await page.keyboard.press('Enter');
const newRow = page
  .locator('li')
  .filter({ has: page.locator('input[value="Call the site office"]') });
await expect(newRow.getByText('pending')).toBeVisible();
await moveTo(newRow.getByText('pending'));
await sleep(1500);
const search = page.getByLabel('Search text');
await scrollTo(search);
await type(search, 'site');
await page.keyboard.press('Enter');
await expect(page.getByText(/computed: (device|client|local)/))
  .toBeVisible({ timeout: 15_000 })
  .catch(() => {});
await moveTo(page.getByText(/computed:/).first()).catch(() => {});
await outage;

// 3. Recovery.
while (performance.now() - scenarioStart < 55_500) await sleep(200);
await scrollTo(newRow);
const recovery = say('recovery');
await expect(newRow.getByText('synced')).toBeVisible({ timeout: 45_000 });
await moveTo(newRow.getByText('synced'));
await recovery;

// 4. The Proactive response card.
await goto('Overview');
const playbook = page.getByText('Proactive response');
const proactive = say('proactive');
await scrollTo(playbook, 'start');
await page.evaluate(() => window.scrollBy({ top: -100, behavior: 'smooth' }));
await moveTo(playbook);
await proactive;

// 5. Conflict.
while (performance.now() - scenarioStart < 72_000) await sleep(200);
await goto('Workspace');
const conflict1 = say('conflict1');
const row = page
  .locator('li')
  .filter({ has: page.locator('input[value="Prepare the site visit"]') });
await context.setOffline(true);
const title = row.getByLabel('Task title');
await click(title);
await page.keyboard.press('End');
await page.keyboard.type(' (mine)', { delay: 60 });
await page.keyboard.press('Enter');
await goto('Sync Center');
await page.route('**/api/sync/**', (r) => r.abort('internetdisconnected'));
await context.setOffline(false);
const select = page.getByLabel('Item to change on another device');
await scrollTo(select);
const value = await select.evaluate(
  (s) => [...s.options].find((o) => o.textContent.includes('Prepare the site visit'))?.value,
);
if (value) await select.selectOption(value);
const remote = page.waitForResponse(
  (r) => r.request().method() === 'PATCH' && /\/api\/tasks\//.test(r.url()) && r.ok(),
);
await click(page.getByRole('button', { name: 'Edit on another device' }));
await remote;
await page.unroute('**/api/sync/**');
await conflict1;
await click(page.getByRole('button', { name: 'Sync now' }).first(), { scroll: false });
const keepMine = page.getByRole('button', { name: 'Keep mine' });
cutStart();
await expect(keepMine).toBeVisible({ timeout: 60_000 });
await sleep(300);
cutEnd();
await scrollTo(keepMine);
await moveTo(keepMine);
await say('conflict2');
await click(keepMine);
await expect(keepMine).toHaveCount(0, { timeout: 30_000 });
await sleep(500);

// 6. Benchmark.
await goto('Benchmark');
await scrollTo(page.getByText(/^Reference results/), 'start');
await page.evaluate(() => window.scrollBy({ top: -100, behavior: 'smooth' }));
await moveTo(page.getByText('Writes lost, of 420'));
await say('bench1');
const b2 = say('bench2');
await sleep(4500);
await moveTo(page.getByText('Failed sync requests'));
await sleep(3500);
await moveTo(page.getByText('Request body sent'));
await b2;
const b3 = say('bench3');
await moveTo(page.getByText('Action to server confirmation'));
await sleep(5000);
await scrollTo(page.getByText(/The 15 s is the forecast/), 'center');
await moveTo(page.getByText(/The 15 s is the forecast/));
await b3;

// 7. How it works: raise latency (visibly, in Sim Lab) so the forecast has something to explain.
const how = say('how');
await click(nav('Sim Lab'), { scroll: false });
await page.evaluate(() => window.scrollTo(0, 0));
await sleep(500);
await click(page.getByRole('button', { name: 'High latency' }), { scroll: false });
await sleep(300);
await click(nav('Overview'), { scroll: false });
await sleep(600);
const fc = page.getByText(/^Forecast · next/);
await scrollTo(fc, 'start');
await page.evaluate(() => window.scrollBy({ top: -100, behavior: 'smooth' }));
await moveTo(fc);
await how;

// 8. Close: no network at all, reload.
await context.setOffline(true);
await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
await sleep(600);
const close = say('close');
await sleep(1500);
await page.evaluate(
  ([x, y]) => {
    window.__cx = x;
    window.__cy = y;
  },
  [mouse.x, mouse.y],
);
await page.reload();
await expect(page.locator('header').getByText(/^Offline$/))
  .toBeVisible({ timeout: 20_000 })
  .catch(() => {});
await page.mouse.move(mouse.x + 1, mouse.y + 1);
await setCaption(CAPTIONS.close);
await close;
await page.evaluate(() => {
  const d = document.createElement('div');
  d.innerHTML =
    '<div style="font:600 46px/1.1 Inter,Segoe UI,sans-serif;letter-spacing:-.02em">WebPulse</div>' +
    '<div style="margin-top:14px;font:400 20px/1.5 Inter,Segoe UI,sans-serif;color:#a1a1aa">SNH’26 · SNH-WD-04 · Predictive Network-Aware Application</div>' +
    '<div style="margin-top:26px;font:500 20px/1.7 ui-monospace,Consolas,monospace;color:#34d399">webpulse-eight.vercel.app<br>github.com/SRIKUMARAN2008/WEBPULSE</div>';
  Object.assign(d.style, {
    position: 'fixed',
    inset: '0',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    background: '#0b0d10',
    color: '#fafafa',
    zIndex: '2147483646',
    opacity: '0',
    transition: 'opacity .6s',
  });
  document.documentElement.appendChild(d);
  requestAnimationFrame(() => (d.style.opacity = '1'));
  document.getElementById('demo-cursor')?.remove();
});
await sleep(3000);
const end = performance.now() / 1000;
await cdp.send('Page.stopScreencast');
await sleep(500);

fs.writeFileSync(
  path.join(WORK, 'timeline.json'),
  JSON.stringify({ frames, end, cues, cuts }, null, 1),
);
console.log(`frames: ${frames.length}, length: ${(end - frames[0]).toFixed(1)} s`);
await browser.close();
