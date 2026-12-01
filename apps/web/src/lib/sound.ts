import { create } from 'zustand';

/*
 * WebPulse sound: an intro theme and UI sound effects, all synthesized with the Web Audio API.
 * No audio files: nothing to download, nothing to license, and it works offline like the rest of
 * the app. Browsers only let audio start after a user gesture, so every call here is a no-op until
 * the page has been interacted with (or the browser allows autoplay for the site).
 */

const KEY = 'webpulse.sound';

function loadPref(): 'on' | 'muted' | null {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'on' || v === 'muted' ? v : null;
  } catch {
    return null;
  }
}

/**
 * Sound is opt-in: muted until the visitor turns it on (the intro asks on the first visit, and
 * the header has a toggle). `chosen` is false until they have made that choice once.
 */
export const useSound = create<{ muted: boolean; chosen: boolean }>(() => {
  const pref = loadPref();
  return { muted: pref !== 'on', chosen: pref !== null };
});

/** Records the visitor's choice without a confirmation sound (used by the intro). */
export function chooseSound(on: boolean): void {
  useSound.setState({ muted: !on, chosen: true });
  try {
    localStorage.setItem(KEY, on ? 'on' : 'muted');
  } catch {
    // Not persisted when storage is blocked; still applies to this session.
  }
}

export function setMuted(muted: boolean): void {
  chooseSound(!muted);
  if (muted) stopIntro();
  else playSfx('toggleOn');
}

/* ------------------------------------------------------------ audio graph */

interface Graph {
  ctx: AudioContext;
  sfx: GainNode;
  music: GainNode;
  reverb: GainNode;
}

let graph: Graph | null = null;
let noiseBuf: AudioBuffer | null = null;

function makeImpulse(ctx: AudioContext, seconds: number): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3;
  }
  return buf;
}

function getGraph(): Graph | null {
  if (graph) return graph;
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;

  const ctx = new Ctor();
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -10;
  limiter.ratio.value = 8;
  limiter.connect(ctx.destination);

  const master = ctx.createGain();
  master.gain.value = 0.9;
  master.connect(limiter);

  const sfx = ctx.createGain();
  sfx.gain.value = 0.8;
  sfx.connect(master);
  const music = ctx.createGain();
  music.connect(master);

  const convolver = ctx.createConvolver();
  convolver.buffer = makeImpulse(ctx, 2.6);
  const reverbOut = ctx.createGain();
  reverbOut.gain.value = 0.45;
  convolver.connect(reverbOut).connect(master);
  const reverb = ctx.createGain();
  reverb.connect(convolver);

  graph = { ctx, sfx, music, reverb };
  return graph;
}

function noise(ctx: AudioContext): AudioBuffer {
  if (noiseBuf) return noiseBuf;
  const len = ctx.sampleRate;
  noiseBuf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = noiseBuf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  return noiseBuf;
}

/** True once the page has had a user gesture (or the browser has no such API). */
function activated(): boolean {
  const ua = (navigator as Navigator & { userActivation?: { hasBeenActive: boolean } })
    .userActivation;
  return ua ? ua.hasBeenActive : true;
}

/** Resumes audio. Call from a user gesture; resolves true when sound can play. */
export async function unlockAudio(): Promise<boolean> {
  const g = getGraph();
  if (!g) return false;
  if (g.ctx.state !== 'running') {
    // resume() can stay pending without a gesture, so don't wait on it forever.
    await Promise.race([g.ctx.resume().catch(() => {}), new Promise((r) => setTimeout(r, 200))]);
  }
  return g.ctx.state === 'running';
}

/** Whether the browser will play sound right now without a gesture (some allow site autoplay). */
export function canAutoplay(): boolean {
  const g = getGraph();
  if (!g) return false;
  if (g.ctx.state !== 'running') void g.ctx.resume().catch(() => {});
  return g.ctx.state === 'running';
}

/* ----------------------------------------------------------- primitives */

interface ToneOpts {
  freq: number;
  at: number;
  dur: number;
  gain: number;
  type?: OscillatorType;
  attack?: number;
  glideTo?: number;
  detune?: number;
  /** Reverb send, 0..1. */
  send?: number;
  /** Lowpass cutoff in Hz. */
  lowpass?: number;
  out: AudioNode;
}

function tone(g: Graph, o: ToneOpts): void {
  const { ctx } = g;
  const osc = ctx.createOscillator();
  osc.type = o.type ?? 'sine';
  osc.frequency.setValueAtTime(o.freq, o.at);
  if (o.glideTo) osc.frequency.exponentialRampToValueAtTime(o.glideTo, o.at + o.dur * 0.8);
  if (o.detune) osc.detune.value = o.detune;

  const env = ctx.createGain();
  const attack = o.attack ?? 0.005;
  env.gain.setValueAtTime(0.0001, o.at);
  env.gain.exponentialRampToValueAtTime(o.gain, o.at + attack);
  env.gain.exponentialRampToValueAtTime(0.0001, o.at + o.dur);

  let head: AudioNode = osc;
  if (o.lowpass) {
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = o.lowpass;
    head.connect(f);
    head = f;
  }
  head.connect(env);
  env.connect(o.out);
  if (o.send) {
    const s = ctx.createGain();
    s.gain.value = o.send;
    env.connect(s).connect(g.reverb);
  }
  osc.start(o.at);
  osc.stop(o.at + o.dur + 0.05);
}

function noiseBurst(
  g: Graph,
  o: {
    at: number;
    dur: number;
    gain: number;
    filter: BiquadFilterType;
    freq: number;
    freqTo?: number;
    q?: number;
    attack?: number;
    out: AudioNode;
    send?: number;
  },
): void {
  const { ctx } = g;
  const src = ctx.createBufferSource();
  src.buffer = noise(ctx);
  src.loop = true;
  const f = ctx.createBiquadFilter();
  f.type = o.filter;
  f.Q.value = o.q ?? 1;
  f.frequency.setValueAtTime(o.freq, o.at);
  if (o.freqTo) f.frequency.exponentialRampToValueAtTime(o.freqTo, o.at + o.dur);
  const env = ctx.createGain();
  const attack = o.attack ?? 0.005;
  env.gain.setValueAtTime(0.0001, o.at);
  env.gain.exponentialRampToValueAtTime(o.gain, o.at + attack);
  env.gain.exponentialRampToValueAtTime(0.0001, o.at + o.dur);
  src.connect(f).connect(env).connect(o.out);
  if (o.send) {
    const s = ctx.createGain();
    s.gain.value = o.send;
    env.connect(s).connect(g.reverb);
  }
  src.start(o.at);
  src.stop(o.at + o.dur + 0.05);
}

/** A heartbeat thump: a sine dropping fast in pitch. */
function thump(g: Graph, at: number, gain: number, out: AudioNode): void {
  tone(g, { freq: 140, glideTo: 42, at, dur: 0.32, gain, attack: 0.004, out });
}

const NOTE = (midi: number) => 440 * 2 ** ((midi - 69) / 12);

/* ---------------------------------------------------------- sound effects */

export type Sfx =
  | 'tick'
  | 'nav'
  | 'open'
  | 'close'
  | 'success'
  | 'info'
  | 'warning'
  | 'alert'
  | 'recover'
  | 'toggleOn'
  | 'toggleOff';

const lastPlayed = new Map<Sfx, number>();
const MIN_GAP_MS: Partial<Record<Sfx, number>> = { tick: 40, alert: 2500, recover: 2500 };

export function playSfx(name: Sfx): void {
  if (useSound.getState().muted || !activated()) return;
  const g = getGraph();
  if (!g) return;
  if (g.ctx.state !== 'running') {
    void g.ctx.resume().catch(() => {});
    return;
  }
  const now = performance.now();
  if (now - (lastPlayed.get(name) ?? 0) < (MIN_GAP_MS[name] ?? 30)) return;
  lastPlayed.set(name, now);

  const t = g.ctx.currentTime + 0.01;
  const out = g.sfx;
  switch (name) {
    case 'tick':
      tone(g, { freq: 2100, at: t, dur: 0.035, gain: 0.035, type: 'triangle', out });
      break;
    case 'nav':
      noiseBurst(g, {
        at: t,
        dur: 0.22,
        gain: 0.05,
        filter: 'bandpass',
        freq: 700,
        freqTo: 3200,
        q: 1.4,
        attack: 0.04,
        out,
      });
      tone(g, { freq: 520, glideTo: 820, at: t, dur: 0.16, gain: 0.035, out, send: 0.2 });
      break;
    case 'open':
      tone(g, { freq: 640, glideTo: 980, at: t, dur: 0.1, gain: 0.06, out });
      tone(g, {
        freq: 1320,
        at: t + 0.05,
        dur: 0.18,
        gain: 0.03,
        type: 'triangle',
        out,
        send: 0.3,
      });
      break;
    case 'close':
      tone(g, { freq: 900, glideTo: 560, at: t, dur: 0.1, gain: 0.05, out });
      break;
    case 'success':
      tone(g, { freq: NOTE(88), at: t, dur: 0.35, gain: 0.06, type: 'triangle', out, send: 0.35 });
      tone(g, {
        freq: NOTE(95),
        at: t + 0.08,
        dur: 0.5,
        gain: 0.06,
        type: 'triangle',
        out,
        send: 0.35,
      });
      break;
    case 'info':
      tone(g, { freq: NOTE(81), at: t, dur: 0.3, gain: 0.05, type: 'triangle', out, send: 0.3 });
      tone(g, {
        freq: NOTE(88),
        at: t + 0.06,
        dur: 0.4,
        gain: 0.04,
        type: 'triangle',
        out,
        send: 0.3,
      });
      break;
    case 'warning':
      tone(g, { freq: NOTE(69), at: t, dur: 0.18, gain: 0.07, type: 'square', lowpass: 1600, out });
      tone(g, {
        freq: NOTE(65),
        at: t + 0.13,
        dur: 0.28,
        gain: 0.07,
        type: 'square',
        lowpass: 1400,
        out,
      });
      break;
    case 'alert':
      // Three bedside-monitor beeps.
      for (let i = 0; i < 3; i++)
        tone(g, { freq: 988, at: t + i * 0.16, dur: 0.09, gain: 0.07, out, send: 0.15 });
      break;
    case 'recover':
      [72, 76, 79, 84].forEach((m, i) =>
        tone(g, {
          freq: NOTE(m),
          at: t + i * 0.07,
          dur: 0.4,
          gain: 0.05,
          type: 'triangle',
          out,
          send: 0.4,
        }),
      );
      break;
    case 'toggleOn':
      tone(g, { freq: 700, glideTo: 1050, at: t, dur: 0.09, gain: 0.05, out });
      break;
    case 'toggleOff':
      tone(g, { freq: 1050, glideTo: 700, at: t, dur: 0.09, gain: 0.05, out });
      break;
  }
}

/* -------------------------------------------------------------- intro song */

/** When (s after start) the intro's big hit lands; the visual intro is timed to match. */
export const INTRO_IMPACT_S = 2.4;
/** Heartbeats before the hit, also drawn as spikes on the intro's ECG trace. */
export const INTRO_BEATS_S = [0, 1.0, 1.8];

let introBus: GainNode | null = null;

/**
 * Plays the ~6.5 s intro theme: a quickening heartbeat and a rising sweep, a hit at
 * INTRO_IMPACT_S, then an Am → F → C pad with a shimmering arpeggio and a closing bell.
 */
export function playIntro(): void {
  if (useSound.getState().muted) return;
  const g = getGraph();
  if (!g || g.ctx.state !== 'running') return;
  stopIntro();

  const { ctx } = g;
  const bus = ctx.createGain();
  bus.connect(g.music);
  introBus = bus;
  const t0 = ctx.currentTime + 0.06;
  const at = (s: number) => t0 + s;

  // 1. Heartbeat (lub-dub) with a monitor blip, getting faster.
  for (const b of INTRO_BEATS_S) {
    thump(g, at(b), 0.85, bus);
    thump(g, at(b + 0.2), 0.5, bus);
    tone(g, { freq: 1046.5, at: at(b), dur: 0.08, gain: 0.04, out: bus, send: 0.3 });
  }

  // 2. Riser into the hit.
  noiseBurst(g, {
    at: at(0.2),
    dur: INTRO_IMPACT_S - 0.2,
    gain: 0.09,
    filter: 'bandpass',
    freq: 300,
    freqTo: 7000,
    q: 2,
    attack: INTRO_IMPACT_S - 0.3,
    out: bus,
    send: 0.3,
  });
  tone(g, {
    freq: 110,
    glideTo: 440,
    at: at(0.4),
    dur: INTRO_IMPACT_S - 0.4,
    gain: 0.05,
    type: 'sawtooth',
    lowpass: 1200,
    attack: INTRO_IMPACT_S - 0.5,
    out: bus,
  });

  // 3. The hit: sub boom + crash.
  const hit = at(INTRO_IMPACT_S);
  tone(g, { freq: 70, glideTo: 30, at: hit, dur: 1.8, gain: 0.9, out: bus });
  noiseBurst(g, {
    at: hit,
    dur: 1.6,
    gain: 0.07,
    filter: 'highpass',
    freq: 4000,
    out: bus,
    send: 0.6,
  });

  // 4. Pad: Am(add9) → F(maj7) → C(add9), detuned saws through an opening filter.
  const chords: { start: number; end: number; notes: number[] }[] = [
    { start: 2.4, end: 3.7, notes: [45, 52, 57, 60, 64, 71] },
    { start: 3.6, end: 4.9, notes: [41, 48, 57, 60, 64, 72] },
    { start: 4.8, end: 6.6, notes: [36, 48, 55, 62, 64, 67] },
  ];
  for (const c of chords) {
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 0.8;
    filter.frequency.setValueAtTime(500, at(c.start));
    filter.frequency.exponentialRampToValueAtTime(3200, at(c.start + 0.6));
    filter.frequency.exponentialRampToValueAtTime(1000, at(c.end));
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, at(c.start));
    env.gain.exponentialRampToValueAtTime(1, at(c.start + 0.04));
    env.gain.setValueAtTime(1, at(c.end - 0.25));
    env.gain.exponentialRampToValueAtTime(0.0001, at(c.end));
    filter.connect(env);
    env.connect(bus);
    const send = ctx.createGain();
    send.gain.value = 0.5;
    env.connect(send).connect(g.reverb);
    for (const m of c.notes) {
      for (const detune of [-8, 8]) {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.value = NOTE(m);
        osc.detune.value = detune;
        const v = ctx.createGain();
        v.gain.value = m < 50 ? 0.045 : 0.03;
        osc.connect(v).connect(filter);
        osc.start(at(c.start));
        osc.stop(at(c.end + 0.05));
      }
    }
  }

  // 5. Arpeggio shimmer over the pad.
  const arp = [81, 84, 88, 93, 88, 84, 83, 84, 77, 81, 84, 89, 84, 81, 79, 84, 84, 88, 91, 96];
  arp.forEach((m, i) =>
    tone(g, {
      freq: NOTE(m),
      at: at(INTRO_IMPACT_S + 0.05 + i * 0.12),
      dur: 0.3,
      gain: 0.03,
      type: 'triangle',
      out: bus,
      send: 0.6,
    }),
  );

  // 6. Pulse continues under the chords, with a soft hat on the off-beats.
  for (let b = INTRO_IMPACT_S + 0.6; b < 4.9; b += 0.6) {
    thump(g, at(b), 0.45, bus);
    noiseBurst(g, {
      at: at(b + 0.3),
      dur: 0.05,
      gain: 0.025,
      filter: 'highpass',
      freq: 8000,
      out: bus,
    });
  }

  // 7. Closing bell on the final chord.
  for (const [mult, gain] of [
    [1, 0.06],
    [2.01, 0.03],
    [3.02, 0.015],
  ] as const) {
    tone(g, { freq: NOTE(84) * mult, at: at(4.8), dur: 1.8, gain, out: bus, send: 0.7 });
  }
}

/** Fades the intro theme out (skip, mute, or leaving the intro early). */
export function stopIntro(fadeS = 0.4): void {
  const bus = introBus;
  if (!bus || !graph) return;
  introBus = null;
  const t = graph.ctx.currentTime;
  bus.gain.setValueAtTime(bus.gain.value, t);
  bus.gain.linearRampToValueAtTime(0, t + fadeS);
  setTimeout(() => bus.disconnect(), (fadeS + 0.1) * 1000);
}

/* ------------------------------------------------------------ wiring */

const CLICKABLE =
  'button, [role="button"], [role="option"], [role="menuitem"], [role="switch"], [role="tab"], input[type="checkbox"], input[type="radio"], summary';

let installed = false;

/**
 * Unlocks audio on the first gesture and adds a soft tick to clicks on controls. Links are left
 * to the navigation sound; anything inside [data-sfx="off"] stays silent.
 */
export function installSoundEffects(): void {
  if (installed || typeof document === 'undefined') return;
  installed = true;
  const unlock = () => void unlockAudio();
  document.addEventListener('pointerdown', unlock, { capture: true, passive: true });
  document.addEventListener('keydown', unlock, { capture: true, passive: true });
  document.addEventListener(
    'click',
    (e) => {
      const el = e.target instanceof Element ? e.target.closest(CLICKABLE) : null;
      if (!el || el.closest('[data-sfx="off"]') || (el as HTMLButtonElement).disabled) return;
      playSfx('tick');
    },
    { capture: true, passive: true },
  );
}
