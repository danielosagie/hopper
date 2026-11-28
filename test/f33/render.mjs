import { hopperEnv } from '../../src/env.mjs';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const out = resolve(hopperEnv('HOPPER_F33_EVIDENCE') || 'research/evidence/f33');
const timeline = JSON.parse(await readFile(join(out, 'timeline.json'), 'utf8'));
const work = await mkdtemp(join(tmpdir(), 'fc-f33-cut-'));
const text = (file, size, y, color, font = 'DejaVuSans') =>
  'drawtext=font=' + font + ':textfile=' + file + ':expansion=none:fontsize=' + size +
  ':fontcolor=' + color + ':x=40:y=' + y;
const common = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y'];
try {
  const media = {};
  for (const name of ['earth-leads', 'highlight']) {
    const files = [];
    for (const [index, [source, start, duration, speed]] of timeline[name].entries()) {
      const [title, note, load, swap] = timeline.chapter[source];
      await writeFile(join(work, 'title'), title);
      await writeFile(join(work, 'note'), note);
      await writeFile(join(work, 'host'), (speed === 1 ? 'Real time' : speed + 'x speed') +
        '   |   Start load ' + load.toFixed(2) + '   |   Swap ' + swap.toFixed(1) + '%');
      const filter = [
        'setpts=PTS/' + speed, 'fps=25', 'tpad=stop_mode=clone:stop_duration=0.08',
        'scale=1200:780', 'setsar=1', 'pad=1280:900:40:78:color=0x16202a',
        text('title', 27, 16, 'white', 'DejaVuSans-Bold'),
        text('note', 16, 51, '0xc9d9e7'),
        text('host', 16, 871, '0xadc1d3'),
      ].join(',');
      const file = name + '-' + index + '.mp4';
      files.push(file);
      await exec('ffmpeg', [...common, '-threads', '2', '-ss', String(start), '-t', String(duration),
        '-i', resolve(hopperEnv('HOPPER_F33_VIDEO') ?? '/tmp/fc-f33-video', timeline.source[source]), '-vf', filter, '-t', String(duration / speed),
        '-an', '-c:v', 'libx264', '-threads', '2', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p', file], { cwd: work });
    }
    const concat = name + '.txt';
    await writeFile(join(work, concat), files.map(file => "file '" + file + "'").join('\n') + '\n');
    const output = join(out, name + '.mp4');
    await exec('ffmpeg', [...common, '-f', 'concat', '-safe', '1', '-i', concat, '-c', 'copy', '-movflags', '+faststart', output],
      { cwd: work });
    const { stdout } = await exec('ffprobe', ['-v', 'error', '-show_entries',
      'format=duration,size:stream=codec_name,width,height,avg_frame_rate', '-of', 'json', output]);
    await exec('ffmpeg', ['-hide_banner', '-v', 'error', '-xerror', '-threads', '2', '-i', output, '-f', 'null', '-']);
    media[name] = { ...JSON.parse(stdout), decoded: true };
  }
  await writeFile(join(out, 'media-check.json'), JSON.stringify(media, null, 2) + '\n');
} finally { await rm(work, { recursive: true, force: true }); }
