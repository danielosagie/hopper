"""Combine Playwright's dashboard and Chromium page recordings using their wall-clock times."""
import argparse
import json
import math
from pathlib import Path
import subprocess
import tempfile
from urllib.parse import urlsplit

FPS = 24
WIDTH, HEIGHT = 1920, 900
PANE_W, PANE_H = 934, 606
FONT = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'


def ffmpeg(*args):
    subprocess.run(['ffmpeg', '-v', 'error', '-nostdin', '-y', *map(str, args)], check=True)


def probe(path):
    return float(subprocess.check_output([
        'ffprobe', '-v', 'error', '-show_entries', 'format=duration',
        '-of', 'default=nw=1:nk=1', str(path),
    ]).strip())


def encode(crf=21):
    return ['-an', '-c:v', 'libx264', '-threads', '3', '-preset', 'veryfast', '-crf', str(crf), '-maxrate', '1500k', '-bufsize', '3000k', '-pix_fmt', 'yuv420p']


def draw(text, x, y, size, color='white'):
    safe = text.replace('\\', r'\\').replace(':', r'\:').replace("'", r"\'").replace('%', r'\%')
    return f"drawtext=fontfile={FONT}:text='{safe}':x={x}:y={y}:fontsize={size}:fontcolor={color}"


def join(outputs, destination, directory):
    manifest = directory / (destination.stem + '.txt')
    manifest.write_text(''.join(f"file '{file}'\n" for file in outputs))
    ffmpeg('-f', 'concat', '-safe', 0, '-i', manifest, '-c', 'copy', '-movflags', '+faststart', destination)


def key(url):
    parsed = urlsplit(url)
    return parsed.hostname, parsed.path.rstrip('/')


def measured_panes(events, dashboard, runs, begin, end):
    candidates = {}
    kept = {key(run['stop']['url']) for run in runs if run.get('stop')}
    for event in events:
        video = event.get('video')
        if not video:
            continue
        row = candidates.setdefault(video, {})
        if event['name'] == 'browser-open':
            row.update(open=event['at'], path=dashboard.parent / video)
        elif event['name'] == 'document' and key(event['url']) in kept:
            row.setdefault('document', event['at'])
        elif event['name'] == 'browser-close':
            row['close'] = event['at']

    clips = []
    for row in candidates.values():
        if not all(field in row for field in ['path', 'document', 'close']) or not row['path'].exists():
            continue
        duration = probe(row['path'])
        start = max(begin, row['document'] + 120)
        stop = min(end, row['close'] - 220, row['open'] + duration * 1000 - 100)
        if stop - start >= 1100:
            clips.append((start, stop, row))
    clips.sort(key=lambda clip: clip[0])

    cursor = begin
    while cursor < end:
        active = [clip for clip in clips if clip[0] <= cursor + 100 and clip[1] > cursor + 1000]
        if active:
            first, last, row = max(active, key=lambda clip: clip[1])
            yield cursor, last, row
            cursor = last
        else:
            next_frame = next((clip[0] for clip in clips if clip[0] > cursor + 100), end)
            yield cursor, next_frame, None
            cursor = next_frame


def build_pane(clips, directory):
    outputs = []
    for index, (first, last, row) in enumerate(clips):
        duration = (last - first) / 1000
        if duration < 1 / FPS:
            continue
        destination = directory / f'pane-{index:04}.mp4'
        video_filter = f'scale={PANE_W}:{PANE_H}:force_original_aspect_ratio=decrease,pad={PANE_W}:{PANE_H}:(ow-iw)/2:(oh-ih)/2:color=0x182326,setsar=1,fps={FPS}'
        if row:
            offset = max(0, (first - row['open']) / 1000)
            source = ['-ss', f'{offset:.3f}', '-i', row['path']]
            video_filter += ',tpad=stop_mode=clone:stop_duration=0.2'
        else:
            source = ['-f', 'lavfi', '-i', f'color=c=0x182326:s={PANE_W}x{PANE_H}:r={FPS}']
            video_filter = draw('Application tabs appear during filling', '(w-tw)/2', '(h-th)/2', 23, '0xb2c3bf')
        ffmpeg(*source, '-t', f'{duration:.3f}', '-vf', video_filter, *encode(24), destination)
        outputs.append(destination)
    pane = directory / 'application-panes.mp4'
    join(outputs, pane, directory)
    return pane


def features(events):
    return {row['name']: row['at'] for row in events if not row.get('video')}


def sections(anchors, begin, end, first_form):
    split = anchors.get('initial-complete', end)
    typed = anchors.get('refill-posted', split)
    refilled = anchors.get('refills-complete', end)
    proof = anchors.get('proof-view', end)
    intervals = [(begin, split, 'Read job boards, rank roles and fill applications'),
                 (split, typed, 'Review the queue and enter shared answers'),
                 (typed, refilled, 'Refill from captured pages and check the answers'),
                 (refilled, proof, 'Review the updated approval queue'),
                 (proof, end, 'Compare answers with the page and check the audit')]
    over = (end - begin) / 1000 > 230
    speed = max(2, math.ceil((end - begin) / 180000)) if over else 1
    for first, last, label in intervals:
        if last <= first:
            continue
        if over and first == begin and first_form > begin + 8500:
            fill_last = min(first_form + 16000, last)
            yield first, first + 8000, 1, label
            yield first + 8000, first_form, speed, label
            yield first_form, fill_last, 1, label
            if fill_last < last:
                yield fill_last, last, speed, label
        elif over and first == typed and last - first > 18000:
            yield first, first + 12500, 1, label
            yield first + 12500, last, speed, label
        else:
            yield first, last, 1, label


def composite(path, pane, dashboard_begin, begin, end, intervals, output, directory):
    renders = []
    for index, (start, stop, speed, label) in enumerate(intervals):
        duration = (stop - start) / 1000
        result = directory / f'chapter-{index:02d}.mp4'
        title = draw('Form Compiler  /  Task dashboard', 22, 30, 24)
        browser = draw('Chromium on WSLg  /  Application', 964, 30, 24)
        note = draw(label, 22, 774, 30)
        rate = draw(f'{speed}× speed' if speed > 1 else 'Real time', 22, 823, 22, '0xb2c3bf')
        filters = (
            f'[0:v]scale={PANE_W}:{PANE_H},setsar=1,fps={FPS},tpad=stop_mode=clone:stop_duration=3[left];'
            f'[1:v]fps={FPS},tpad=stop_mode=clone:stop_duration=4[right];'
            f'[left][right]hstack=shortest=1,pad={WIDTH}:{HEIGHT}:(ow-iw)/2:77:color=0x182326,'
            f'{title},{browser},{note},{rate},setpts=PTS/{speed},fps={FPS}[video]'
        )
        ffmpeg('-ss', f'{(start-dashboard_begin)/1000:.3f}', '-t', f'{duration:.3f}', '-i', path,
               '-ss', f'{(start-begin)/1000:.3f}', '-t', f'{duration:.3f}', '-i', pane,
               '-filter_complex_threads', 2, '-filter_complex', filters, '-map', '[video]',
               '-t', f'{duration/speed:.3f}', *encode(), result)
        renders.append(result)
    join(renders, output, directory)


def output_time(segments, at):
    previous = 0
    for start, stop, speed, _ in segments:
        if at <= stop:
            return previous + (max(start, at) - start) / 1000 / speed
        previous += (stop - start) / 1000 / speed
    return previous


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('scratch', type=Path)
    parser.add_argument('evidence', type=Path)
    args = parser.parse_args()
    args.evidence.mkdir(parents=True, exist_ok=True)
    events = [json.loads(line) for line in (args.scratch / 'video.jsonl').read_text().splitlines()]
    runs = json.loads((args.evidence / 'runs.json').read_text())
    anchors = features(events)
    start = next(row for row in events if row['name'] == 'dashboard-open')
    dashboard = args.scratch / 'video' / start['video']
    begin = max(anchors['start-task'] - 1700, start['at'] + 350)
    end = min(anchors['dashboard-end'], start['at'] + int(probe(dashboard)*1000))
    clips = list(measured_panes(events, dashboard, runs, begin, end))
    first_form = next(first for first, _, row in clips if row)
    intervals = list(sections(anchors, begin, end, first_form))
    output = args.evidence / 'long-task.mp4'
    with tempfile.TemporaryDirectory(prefix='fc-f20-render-') as work:
        directory = Path(work)
        pane = build_pane(clips, directory)
        composite(dashboard, pane, start['at'], begin, end, intervals, output, directory)
        chapters = [
            (begin, 4), (first_form + 700, 5), (anchors['initial-complete'] + 500, 4),
            (anchors.get('type-answers', anchors['initial-complete']) + 900, 5),
            (anchors.get('refill-posted', anchors['initial-complete']) + 1500, 4),
            (anchors['proof-view'] + 200, 5),
        ]
        highlights = []
        for index, (at, duration) in enumerate(chapters):
            destination = directory / f'highlight-{index}.mp4'
            ffmpeg('-ss', f'{output_time(intervals, at):.3f}', '-i', output, '-t', duration, *encode(), destination)
            highlights.append(destination)
        join(highlights, args.evidence / 'highlight.mp4', directory)
    stills = [('filling', first_form + 2600), ('approval-queue', anchors['initial-complete'] + 1100),
              ('proof-audit', anchors['proof-view'] + 800)]
    for name, at in stills:
        ffmpeg('-ss', f'{output_time(intervals, at):.3f}', '-i', output, '-frames:v', 1, args.evidence / (name + '.png'))
    receipt = {'videoSeconds': probe(output), 'highlightSeconds': probe(args.evidence / 'highlight.mp4'),
               'chapters': [{'from': start, 'to': stop, 'speed': speed, 'label': label}
                            for start, stop, speed, label in intervals]}
    (args.evidence / 'video-timeline.json').write_text(json.dumps(receipt, indent=2) + '\n')


if __name__ == '__main__':
    main()
