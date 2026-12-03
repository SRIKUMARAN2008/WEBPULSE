// Turns record.mjs output into an MP4: frames at their real timing (30 fps), narration clips
// placed where each line started. Usage: node compose.mjs <tts-dir> <work-dir> <out.mp4>
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const [TTS, WORK, OUT] = process.argv.slice(2);
const {
  frames,
  end: recEnd,
  cues,
  cuts = [],
} = JSON.parse(fs.readFileSync(path.join(WORK, 'timeline.json'), 'utf8'));
const t0 = frames[0];
// Optional extra cuts in seconds from the start of the recording, e.g. '[[109.5,112.5]]',
// and seconds to trim from the end.
for (const [a, b] of JSON.parse(process.argv[5] ?? '[]')) cuts.push([t0 + a, t0 + b]);
const endTrim = Number(process.argv[6] ?? 0);
const end = recEnd - endTrim;
// Seconds of [a, b) that fall inside cut ranges, and a recorded time mapped onto the cut video.
const cutIn = (a, b) =>
  cuts.reduce((s, [c0, c1]) => s + Math.max(0, Math.min(b, c1) - Math.max(a, c0)), 0);
const shift = (t) => t - t0 - cutIn(t0, t);
const fwd = (p) => p.replace(/\\/g, '/');

// Concat list: each frame shown until the next one arrives.
const lines = [];
frames.forEach((t, i) => {
  const next = i + 1 < frames.length ? frames[i + 1] : end;
  const keep = next - t - cutIn(t, next);
  if (keep < 0.0005) return;
  lines.push(`file '${fwd(path.join(WORK, 'frames', `f${String(i).padStart(6, '0')}.jpg`))}'`);
  lines.push(`duration ${keep.toFixed(4)}`);
});
lines.push(lines.at(-2)); // concat demuxer quirk: repeat the last file
fs.writeFileSync(path.join(WORK, 'frames.txt'), lines.join('\n'));

const args = ['-y', '-f', 'concat', '-safe', '0', '-i', path.join(WORK, 'frames.txt')];
for (const c of cues) args.push('-i', path.join(TTS, `${c.name}.wav`));
const delays = cues.map((c, i) => {
  const ms = Math.max(0, Math.round(shift(c.at) * 1000));
  return `[${i + 1}:a]adelay=${ms}|${ms},aresample=48000[a${i}]`;
});
const filter = [
  ...delays,
  `${cues.map((_, i) => `[a${i}]`).join('')}amix=inputs=${cues.length}:normalize=0,loudnorm=I=-16:TP=-1.5:LRA=11[aout]`,
  `[0:v]fps=30,scale=1920:1080:flags=lanczos,format=yuv420p[vout]`,
].join(';');
args.push(
  '-filter_complex',
  filter,
  '-map',
  '[vout]',
  '-map',
  '[aout]',
  '-c:v',
  'libx264',
  '-preset',
  'slow',
  '-crf',
  '18',
  '-c:a',
  'aac',
  '-b:a',
  '160k',
  '-ar',
  '48000',
  '-t',
  shift(end).toFixed(2),
  '-movflags',
  '+faststart',
  OUT,
);
execFileSync('ffmpeg', args, { stdio: ['ignore', 'ignore', 'inherit'] });
console.log(`wrote ${OUT} (${shift(end).toFixed(1)} s, ${cutIn(t0, end).toFixed(1)} s cut)`);
