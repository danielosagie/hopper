import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { loadavg } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export const width = 1280;
export const height = 720;

export async function startDisplay() {
  const display = spawn('Xvfb', ['-displayfd', '1', '-screen', '0', `${width}x${height}x24`, '-nolisten', 'tcp'],
    { stdio: ['ignore', 'pipe', 'inherit'] });
  const ready = await Promise.race([
    once(display.stdout, 'data').then(([data]) => ':' + data.toString().trim()),
    once(display, 'exit').then(() => { throw Error('The dedicated Xvfb display exited during startup.'); }),
  ]);
  return { address: ready, close() { display.kill('SIGTERM'); } };
}

export async function startCapture(directory, display) {
  await mkdir(directory, { recursive: true });
  const clockPath = resolve(directory, 'clock.txt');
  let taskStart;
  let taskEnd;
  const update = () => {
    const end = taskEnd ?? performance.now();
    const elapsed = taskStart === undefined ? 0 : (end - taskStart) / 1000;
    return writeFile(clockPath, `${elapsed.toFixed(1)} s  ·  PC load ${loadavg()[0].toFixed(1)} (1 min)`);
  };
  await update();
  const clock = setInterval(() => update().catch(() => {}), 350);
  const file = join(directory, 'raw.mp4');
  const filters = 'drawtext=font=DejaVu Sans:fontsize=22:fontcolor=white:box=1:boxcolor=0x10172d:boxborderw=8:x=16:y=h-th-20' +
    ':textfile=' + clockPath + ':reload=1';
  const recordingStart = performance.now();
  const ffmpeg = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'x11grab', '-video_size', `${width}x${height}`,
    '-framerate', '12', '-i', display, '-vf', filters, '-an', '-threads', '2', '-c:v', 'libx264', '-preset', 'ultrafast',
    '-crf', '26', '-pix_fmt', 'yuv420p', file], { stdio: ['pipe', 'ignore', 'inherit'] });
  ffmpeg.stdin.on('error', () => {});
  const finished = once(ffmpeg, 'close');
  finished.catch(() => {});
  await delay(600);
  return {
    begin() { taskStart = performance.now(); return taskStart - recordingStart; },
    end() { taskEnd ??= performance.now(); return taskEnd - taskStart; },
    async close() {
      clearInterval(clock);
      ffmpeg.stdin.end('q\n');
      const [code] = await finished;
      if (code !== 0) throw Error('ffmpeg exited with status ' + code);
      return file;
    },
  };
}
