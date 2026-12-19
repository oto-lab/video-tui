import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { createInterface, emitKeypressEvents } from 'node:readline';
import { pipeline } from 'node:stream/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { ReadStream } from 'node:tty';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const { stdin, stdout } = process;
const FPS = 30;
const FRAME_MS = 1000 / FPS;
const PCM = ['-f', 's16le', '-ar', '48000'];
const COLORS = {
  none: '\x1b[38;2;255;255;255;48;2;0;0;0m',
  white: '\x1b[38;2;102;102;102;49m',
  black: '\x1b[38;2;255;255;255;49m',
};

function glyphs(n, cp, gaps) {
  return Array.from({ length: n }, (_, i) => gaps[i] ?? String.fromCodePoint(cp++));
}
const MODES = {
  block: [1, [1, 2], ' ▀▄█'],
  braille: [2, [1, 8, 2, 16, 4, 32, 64, 128], glyphs(256, 0x2801, { 0: ' ' })],
  sextant: [2, [1, 2, 4, 8, 16, 32], glyphs(64, 0x1fb00, { 0: ' ', 21: '▌', 42: '▐', 63: '█' })],
};

const { values, positionals } = parseArgs({ allowPositionals: true, options: {
  transparent: { type: 'string', short: 't', default: 'none' },
  mode: { type: 'string', short: 'm', default: 'block' },
  volume: { type: 'string', short: 'v', default: 'on' },
} });
let { transparent, mode } = values;
let muted = values.volume === 'off';
if (positionals.length > 1 || !stdin.isTTY || !stdout.isTTY || !Object.hasOwn(COLORS, transparent) ||
    !Object.hasOwn(MODES, mode) || !['on', 'off'].includes(values.volume)) process.exit(1);
const videoPath = positionals.length ? resolve(positionals[0]) : fileURLToPath(new URL('./assets/demo.webm', import.meta.url));

function decode(input, output, stderr = 'inherit') {
  return spawn('ffmpeg', ['-v', 'error', '-nostdin', ...input, '-i', videoPath, ...output, 'pipe:1'], {
    stdio: ['ignore', 'pipe', stderr], windowsHide: true,
  });
}

async function* frames(stream) {
  let pending = Buffer.alloc(0);
  let width, height, aspect, size;
  for await (const chunk of stream) {
    pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
    if (!size) {
      const end = pending.indexOf(10);
      if (end < 0) continue;
      const header = pending.toString('ascii', 0, end);
      [, width, height] = /^YUV4MPEG2 W(\d+) H(\d+)/.exec(header).map(Number);
      const [, sarX, sarY] = / A(\d+):(\d+)/.exec(header)?.map(Number) ?? [];
      aspect = width / height * (sarX && sarY ? sarX / sarY : 1);
      size = width * height + 'FRAME\n'.length;
      pending = pending.subarray(end + 1);
    }
    while (pending.length >= size) {
      yield { width, height, aspect, pixels: pending.subarray('FRAME\n'.length, size) };
      pending = pending.subarray(size);
    }
  }
}

function render({ width, height, aspect, pixels }, { columns, rows }) {
  const [dx, bits, chars] = MODES[mode];
  const dy = bits.length / dx;
  const w = Math.min(columns, Math.max(1, Math.round(rows * 2 * aspect)));
  const h = Math.min(rows, Math.max(1, Math.round(w / (2 * aspect))));
  const left = Math.floor((columns - w) / 2) + 1;
  const top = Math.floor((rows - h) / 2) + 1;
  const sx = width / (w * dx), sy = height / (h * dy);
  const invert = transparent === 'white' ? chars.length - 1 : 0;
  let screen = COLORS[transparent];
  for (let row = 0; row < h; row++) {
    screen += `\x1b[${top + row};${left}H`;
    for (let col = 0; col < w; col++) {
      let mask = invert;
      for (let i = 0; i < bits.length; i++) {
        const x = Math.floor((col * dx + i % dx + 0.5) * sx);
        const y = Math.floor((row * dy + Math.floor(i / dx) + 0.5) * sy);
        if (pixels[y * width + x] >= 128) mask ^= bits[i];
      }
      screen += chars[mask];
    }
  }
  return screen;
}

function playAudio() {
  const decoder = decode(['-re'], ['-map', '0:a:0', '-af', 'aresample=async=1:first_pts=0', '-ac', '2', ...PCM], 'ignore');
  const player = spawn('ffplay', [
    '-hide_banner', '-loglevel', 'warning', '-stats', '-nodisp', '-autoexit', '-nofind_stream_info',
    '-probesize', '32', ...PCM, '-ch_layout', 'stereo', '-i', 'pipe:0',
  ], { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true });

  let ready, clock;
  const started = new Promise(resolve => { ready = resolve; });
  function close() {
    decoder.kill();
    player.kill();
    clearTimeout(timeout);
    clock ??= performance.now();
    ready();
  }
  const timeout = setTimeout(close, 3000);
  decoder.on('error', close);
  player.on('error', close).on('close', close);
  createInterface({ input: player.stderr }).on('line', line => {
    const match = /^\s*(-?\d+\.\d+)\s+M-A:/.exec(line);
    if (!match) return;
    clock = performance.now() - Number(match[1]) * 1000;
    clearTimeout(timeout);
    ready();
  });
  const done = pipeline(decoder.stdout, async function* (pcm) {
    for await (const chunk of pcm) yield muted ? chunk.fill(0) : chunk;
  }, player.stdin).catch(close);
  return { started, time: () => performance.now() - clock, close, done };
}

function next(value, choices) {
  const keys = Object.keys(choices);
  return keys[(keys.indexOf(value) + 1) % keys.length];
}

emitKeypressEvents(stdin);
stdin.setRawMode(true);
stdout.write('\x1b[?1049h\x1b[?25l\x1b[2J');
const video = decode([], [
  '-map', '0:V:0', '-vf', `fps=${FPS}:start_time=0,scale=320:320:force_original_aspect_ratio=decrease`,
  '-pix_fmt', 'gray', '-f', 'yuv4mpegpipe',
]);
const audio = playAudio();
let quitting = false;
function quit() {
  quitting = true;
  video.kill();
  audio.close();
}
video.on('error', quit);
stdin.on('keypress', (_, { name, ctrl }) => {
  if (name === 't') transparent = next(transparent, COLORS);
  if (name === 'm') mode = next(mode, MODES);
  if (name === 'v') muted = !muted;
  if (name === 'q' || (ctrl && name === 'c')) quit();
});
process.once('SIGINT', quit);
process.once('SIGTERM', quit);
stdout.on('resize', () => stdout.write('\x1b[0m\x1b[2J'));

try {
  await audio.started;
  let time = 0;
  for await (const frame of frames(video.stdout)) {
    if (quitting) break;
    const delay = time - audio.time();
    time += FRAME_MS;
    if (delay > 0) await sleep(delay);
    if (quitting) break;
    if (delay > -FRAME_MS && stdout.columns && stdout.rows && !stdout.writableNeedDrain) {
      stdout.write(render(frame, stdout));
    }
  }
  if (!quitting) await sleep(Math.max(0, time - audio.time()));
} finally {
  quit();
  stdout.write('\x1b[0m\x1b[?25h\x1b[?1049l');
  // Use an idle handle to restore Windows console mode while stdin has a pending read.
  const input = process.platform === 'win32' ? new ReadStream(0).setRawMode(true) : stdin;
  input.setRawMode(false).destroy();
  stdin.destroy();
  await audio.done;
}
