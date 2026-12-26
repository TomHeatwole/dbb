#!/usr/bin/env node
/**
 * Regenerate MOO_VARIANT_COUNT pitch/length variants from audio/moo.mp3 (CC0 JarredGibb).
 * Requires ffmpeg on PATH.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'public/games/audio/moo.mp3');
const outDir = path.join(root, 'public/games/audio/moos');
const COUNT = 20;

const pairs = [
  [0.82, 1.85], [0.86, 1.65], [0.90, 1.5], [0.94, 1.4], [0.98, 1.3],
  [1.0, 1.94], [1.04, 1.25], [1.08, 1.15], [1.12, 1.05], [1.16, 0.95],
  [0.78, 1.75], [0.84, 1.2], [0.91, 1.8], [0.97, 1.1], [1.03, 1.55],
  [1.09, 1.0], [1.14, 1.35], [1.2, 0.88], [0.88, 1.05], [1.06, 1.7],
];

if (!fs.existsSync(src)) {
  console.error('Missing source:', src);
  process.exit(1);
}
fs.mkdirSync(outDir, { recursive: true });

for (let i = 0; i < COUNT; i += 1) {
  const [pitch, trim] = pairs[i];
  const fade = Math.max(0, trim - 0.18);
  const dest = path.join(outDir, `moo-${String(i).padStart(2, '0')}.mp3`);
  const af = `asetrate=44100*${pitch},aresample=44100,atrim=0:${trim},afade=t=out:st=${fade}:d=0.15,volume=0.95`;
  execFileSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-i', src, '-af', af, '-ar', '44100', '-ac', '1', dest], {
    stdio: 'inherit',
  });
}

console.log(`Wrote ${COUNT} moos to ${outDir}`);