import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { demos, machine, tasks } from './fixture.mjs';

const [working = 'w4-runs/demo', taskId = tasks.demo.id] = process.argv.slice(2);
const task = demos.find(candidate => candidate.id === taskId);
if (!task) throw Error('Unknown demo task ' + taskId);
const root = resolve(working);
const panels = [
  ['hopper-luna', 'Hopper / Luna'],
  ['playwriter-luna', 'Playwriter / Luna'],
  ['hopper-opus', 'Hopper / Opus 5.5'],
  ['hopper-local', 'Hopper / local model'],
];
const seconds = ms => (ms / 1000).toFixed(3);
const run = promisify(execFile);
const inputs = [];
const filters = [];
let longest = 0;
const before = await machine();
await mkdir(root, { recursive: true });
for (const [index, [directory, panelLabel]] of panels.entries()) {
  const source = join(root, directory);
  const receipt = JSON.parse(await readFile(join(source, taskId + '.json'), 'utf8'));
  const label = directory === 'hopper-local' ? `Hopper / ${receipt.model === 'local:holo31-4b' ? 'Holo3.1 4B' : 'Qwen3 4B'}` : panelLabel;
  if ((receipt.taskId ?? receipt.task) !== taskId) throw Error('Wrong task recording for ' + label);
  if (!Number.isFinite(receipt.videoStartMs) || !Number.isFinite(receipt.elapsedMs)) throw Error('Missing recording timing for ' + label);
  longest = Math.max(longest, receipt.elapsedMs);
  inputs.push('-ss', seconds(receipt.videoStartMs), '-i', join(source, 'raw.mp4'));
  const title = join(root, directory + '-label.txt');
  const outcome = join(root, directory + '-outcome.txt');
  const outcomeColor = receipt.verdict.outcome === 'proven' ? '0x9be2c1' : '0xffc995';
  await writeFile(title, label);
  await writeFile(outcome, `${receipt.verdict.outcome.toUpperCase()}   ${(receipt.elapsedMs / 1000).toFixed(1)} s   ${receipt.verdict.writes.length} writes`);
  filters.push(`[${index}:v]fps=12,scale=960:540,setsar=1,tpad=stop_mode=clone:stop_duration=90,` +
    `drawbox=w=960:h=48:x=0:y=0:color=0x10172d:t=fill,` +
    `drawtext=font=DejaVu Sans:fontcolor=white:fontsize=22:x=18:y=11:textfile=${title},` +
    `drawtext=font=DejaVu Sans:fontcolor=${outcomeColor}:fontsize=21:x=w-tw-18:y=12:textfile=${outcome}:enable='gte(t,${seconds(receipt.elapsedMs)})'[p${index}]`);
}
const duration = Number(seconds(longest + 3_000));
if (duration >= 90) throw Error('The source runs exceed the 90 second video limit.');
const title = join(root, 'title.txt');
await writeFile(title, 'Dispatch desk   /   One unseen task, four isolated browsers\n' +
  task.caption);
filters.push(`[p0][p1][p2][p3]xstack=inputs=4:layout=0_0|960_0|0_540|960_540,` +
  `pad=1920:1168:0:88:color=0x172139,drawtext=font=DejaVu Sans:fontcolor=white:fontsize=24:x=20:y=14:line_spacing=8:textfile=${title}[out]`);
const video = join(root, 'hopper-demo.mp4');
const start = performance.now();
await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...inputs, '-filter_complex_threads', '2', '-filter_complex', filters.join(';'),
  '-map', '[out]', '-an', '-threads', '2', '-t', String(duration), '-c:v', 'libx264', '-preset', 'fast', '-crf', '19',
  '-pix_fmt', 'yuv420p', '-movflags', '+faststart', video]);
const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration,size:stream=width,height,avg_frame_rate', '-of', 'json', video]);
const probe = JSON.parse(stdout);
if (!(Number(probe.format.duration) < 90)) throw Error('The rendered video exceeds 90 seconds.');
await writeFile(join(root, 'render.json'), JSON.stringify({ video, probe, renderMs: performance.now() - start, before, after: await machine() }, null, 2) + '\n');
console.log(video);
