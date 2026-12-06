import { spawn } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { loadavg } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export const width = 1280;
export const height = 720;

export async function startDisplay() {
  const number = randomInt(90, 500);
  const display = spawn('Xvfb', [':' + number, '-displayfd', '1', '-screen', '0', `${width}x${height}x24`, '-nolisten', 'tcp'],
    { stdio: ['ignore', 'pipe', 'pipe'] });
  let diagnostic = '';
  display.stderr.setEncoding('utf8').on('data', chunk => { diagnostic = (diagnostic + chunk).slice(-1000); });
  const exited = once(display, 'close');
  const ready = await Promise.race([
    once(display.stdout, 'data').then(([data]) => ':' + data.toString().trim()),
    exited.then(() => { throw Error('Xvfb exited during startup. Run the recorder with record.sh.\n' + diagnostic); }),
  ]);
  return { address: ready, async close() { display.kill('SIGTERM'); await exited; } };
}

export async function startCapture(directory, display) {
  await mkdir(directory, { recursive: true });
  const clockPath = resolve(directory, 'clock.txt');
  let taskStart;
  let taskEnd;
  const update = async () => {
    const end = taskEnd ?? performance.now();
    const elapsed = taskStart === undefined ? 0 : (end - taskStart) / 1000;
    await writeFile(clockPath + '.next', `${elapsed.toFixed(1)} s  ·  PC load ${loadavg()[0].toFixed(1)} (1 min)`);
    await rename(clockPath + '.next', clockPath);
  };
  await update();
  let ticking;
  const clock = setInterval(() => {
    ticking ??= update().catch(() => {}).finally(() => { ticking = undefined; });
  }, 500);
  const file = join(directory, 'raw.mp4');
  const filters = 'drawtext=font=DejaVu Sans:fontsize=22:fontcolor=white:box=1:boxcolor=0x10172d:boxborderw=8:x=16:y=h-th-20' +
    ':textfile=' + clockPath + ':reload=1';
  const ffmpeg = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-progress', 'pipe:3', '-y', '-f', 'x11grab', '-video_size', `${width}x${height}`,
    '-framerate', '12', '-i', display, '-vf', filters, '-an', '-threads', '2', '-c:v', 'libx264', '-preset', 'ultrafast',
    '-crf', '26', '-pix_fmt', 'yuv420p', file], { stdio: ['pipe', 'ignore', 'inherit', 'pipe'] });
  ffmpeg.stdin.on('error', () => {});
  const finished = once(ffmpeg, 'close');
  finished.catch(() => {});
  let recordingStart;
  try {
    recordingStart = await Promise.race([
      once(ffmpeg.stdio[3], 'data').then(([data]) =>
        performance.now() - Number(data.toString().match(/out_time_us=(\d+)/)?.[1] ?? 0) / 1000),
      finished.then(() => { throw Error('ffmpeg closed before recording the display.'); }),
      delay(120_000, null, { ref: false }).then(() => { throw Error('ffmpeg did not record a first frame.'); }),
    ]);
    ffmpeg.stdio[3].resume();
  } catch (error) {
    clearInterval(clock);
    ffmpeg.kill('SIGTERM');
    throw error;
  }
  return {
    begin() { taskStart = performance.now(); return taskStart - recordingStart; },
    end() { taskEnd ??= performance.now(); return taskEnd - taskStart; },
    async close() {
      clearInterval(clock);
      await ticking;
      ffmpeg.stdin.end('q\n');
      const [code] = await finished;
      if (code !== 0) throw Error('ffmpeg exited with status ' + code);
      return file;
    },
  };
}
