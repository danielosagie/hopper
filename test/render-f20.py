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
    safe = text.replace('\\', r'\\').replace(':', r'\:').replace("'", r"\'")
    return f"drawtext=fontfile={FONT}:text='{safe}':expansion=none:x={x}:y={y}:fontsize={size}:fontcolor={color}"


def join(outputs, destination, directory):
    manifest = directory / (destination.stem + '.txt')
    manifest.write_text(''.join(f"file '{file}'\n" for file in outputs))
    ffmpeg('-f', 'concat', '-safe', 0, '-i', manifest, '-c', 'copy', '-movflags', '+faststart', destination)


def key(url):
    parsed = urlsplit(url)
    path = parsed.path.rstrip('/')
    return parsed.hostname, path, parsed.query if path == '/embed/job_app' else ''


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
            video_filter = f'fps={FPS},setsar=1'
        ffmpeg(*source, '-t', f'{duration:.3f}', '-vf', video_filter, *encode(24), destination)
        outputs.append(destination)
    pane = directory / 'application-panes.mp4'
    join(outputs, pane, directory)
    return pane


def features(events):
    return {row['name']: row['at'] for row in events if not row.get('video')}


def sections(anchors, begin, end, first_form, speed):
    split = anchors.get('initial-complete', end)
    typed = anchors.get('refill-posted', split)
    refilled = anchors.get('refills-complete', end)
    proof = anchors.get('proof-view', end)
    if 'queue-review' in anchors:
        label = 'Refill the six country menus from captured forms' if anchors.get('proof-replay') else (
            'Continue filling the saved queue' if anchors.get('continuation') else 'Read job boards, rank roles and fill applications')
        return_intervals = [(begin, split, label),
                            (split, proof, 'Review companies, ranking reasons and unanswered questions'),
                            (proof, end, 'Compare answers with the page and check the audit')]
    elif 'type-answers' in anchors:
        label = 'Continue filling the saved queue' if anchors.get('continuation') else 'Read job boards, rank roles and fill applications'
        return_intervals = [(begin, split, label),
                 (split, typed, 'Review the queue and enter shared answers'),
                 (typed, refilled, 'Refill from captured pages and check the answers'),
                 (refilled, proof, 'Review the updated approval queue'),
                 (proof, end, 'Compare answers with the page and check the audit')]
    else:
        return_intervals = [(begin, split, 'Read job boards, rank roles and fill applications'),
                            (split, proof, 'Review the queue and application questions'),
                            (proof, end, 'Compare answers with the page and check the audit')]
    over = speed > 1
    for first, last, label in return_intervals:
        if last <= first:
            continue
        if over and first == begin and first_form > begin + 8500:
            fill_last = min(first_form + 16000, last)
            yield first, first + 8000, 1, label
            yield first + 8000, first_form, speed, label
            yield first_form, fill_last, 1, label
            if fill_last < last:
                yield fill_last, last, speed, label
        elif over and first == begin and last - first > 20000:
            yield first, first + 16000, 1, label
            yield first + 16000, last, speed, label
        elif over and first == typed and last - first > 18000:
            yield first, first + 12500, 1, label
            yield first + 12500, last, speed, label
        else:
            yield first, last, 1, label


def chapter_load(samples, start, stop):
    window = [row for row in samples if start <= row['at'] < stop]
    lead = next((row for row in reversed(samples) if row['at'] < start), None)
    if lead:
        window.insert(0, lead)
    if not window:
        return {}
    load = [row['load1'] for row in window if isinstance(row['load1'], (int, float))]
    swap = [row['swap'] for row in window if isinstance(row['swap'], (int, float))]
    return {'load1Min': min(load, default=None), 'load1Max': max(load, default=None),
            'swapMax': max(swap, default=None)}


def composite(path, pane, dashboard_begin, begin, intervals, output, directory, samples=()):
    renders = []
    for index, (start, stop, speed, label) in enumerate(intervals):
        duration = (stop - start) / 1000
        result = directory / f'chapter-{index:02d}.mp4'
        title = draw('Form Compiler  /  Task dashboard', 22, 30, 24)
        browser = draw('Chromium on Xvfb  /  Application' if samples else 'Chromium on WSLg  /  Application', 964, 30, 24)
        note = draw(label, 22, 774, 30)
        rate = draw(f'{speed}× speed' if speed > 1 else 'Real time', 22, 823, 22, '0xb2c3bf')
        load = chapter_load(samples, start, stop)
        if load:
            averages = 'unavailable' if load['load1Min'] is None else f"{load['load1Min']:.2f} to {load['load1Max']:.2f}"
            swap = 'unavailable' if load['swapMax'] is None else f"up to {load['swapMax']:.0%}"
            text = f'1-minute load {averages}   /   Swap {swap}'
            rate += ',' + draw(text, 205, 823, 22, '0xb2c3bf')
        solo = label.startswith(('Review', 'Compare'))
        dashboard_source = ['-ss', f'{(start-dashboard_begin)/1000:.3f}', '-t', f'{duration:.3f}', '-i', path]
        if solo:
            source = dashboard_source
            filters = (f'[0:v]scale=1044:676,setsar=1,fps={FPS},tpad=stop_mode=clone:stop_duration=3,'
                       f'pad={WIDTH}:{HEIGHT}:(ow-iw)/2:77:color=0x182326,{title},{note},{rate},setpts=PTS/{speed},fps={FPS}[video]')
        else:
            source = dashboard_source + ['-ss', f'{(start-begin)/1000:.3f}', '-t', f'{duration:.3f}', '-i', pane]
            filters = (
                f'[0:v]scale={PANE_W}:{PANE_H},setsar=1,fps={FPS},tpad=stop_mode=clone:stop_duration=3[left];'
                f'[1:v]fps={FPS},tpad=stop_mode=clone:stop_duration=4[right];'
                f'[left][right]hstack=shortest=1,pad={WIDTH}:{HEIGHT}:(ow-iw)/2:77:color=0x182326,'
                f'{title},{browser},{note},{rate},setpts=PTS/{speed},fps={FPS}[video]'
            )
        ffmpeg(*source, '-filter_complex_threads', 2, '-filter_complex', filters, '-map', '[video]',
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


def session(scratch, followup=False):
    file = 'video-followup.jsonl' if followup else 'video.jsonl'
    events = [json.loads(line) for line in (scratch / file).read_text().splitlines()]
    anchors = features(events)
    start = next(row for row in events if row['name'] == 'dashboard-open')
    dashboard = scratch / 'video' / start['video']
    duration = int(probe(dashboard) * 1000)
    # Chromium starts encoding after the target opens. Align the capture's end with the final recorded frame.
    started = max(start['at'], anchors['dashboard-end'] - duration)
    begin = max(anchors.get('start-task', anchors['initial-complete']) - 1700, started + 80)
    end = min(anchors['dashboard-end'], started + duration)
    return events, anchors, started, dashboard, begin, end


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('scratch', type=Path)
    parser.add_argument('evidence', type=Path)
    args = parser.parse_args()
    args.evidence.mkdir(parents=True, exist_ok=True)
    runs = json.loads((args.evidence / 'runs.json').read_text())
    events, anchors, started, dashboard, begin, end = session(args.scratch)
    samples = sorted((row for row in events if row['name'] == 'load-sample'), key=lambda row: row['at'])
    has_followup = (args.scratch / 'video-followup.jsonl').is_file()
    duration = end - begin
    if has_followup:
        extra, extra_anchors, extra_started, extra_dashboard, extra_begin, extra_end = session(args.scratch, True)
        extra_samples = sorted((row for row in extra if row['name'] == 'load-sample'), key=lambda row: row['at'])
        if (args.evidence / 'proof-replay-key.json').is_file():
            extra_anchors['proof-replay'] = True
        if 'queue-review' in extra_anchors:
            extra_anchors['continuation'] = extra_begin
        end = min(end, anchors['proof-view'])
        duration = end - begin + extra_end - extra_begin

    speed = max(2, math.ceil(duration / 165000)) if duration > 230000 else 1
    clips = list(measured_panes(events, dashboard, runs, begin, end))
    first_form = next(first for first, _, row in clips if row)
    first_visible = next((last - min(1500, (last - first) // 3) for first, last, row in clips
                          if row and last - first > 4500), first_form + 2600)
    intervals = list(sections(anchors, begin, end, first_form, speed))
    output = args.evidence / 'long-task.mp4'
    with tempfile.TemporaryDirectory(prefix='fc-f20-render-') as work:
        directory = Path(work)
        pane = build_pane(clips, directory)
        main_cut = directory / 'initial.mp4' if has_followup else output
        composite(dashboard, pane, started, begin, intervals, main_cut, directory, samples)
        if has_followup:
            second_dir = directory / 'followup'
            second_dir.mkdir()
            extra_clips = list(measured_panes(extra, extra_dashboard, runs, extra_begin, extra_end))
            first_extra_form = next((first for first, _, row in extra_clips if row), extra_begin + 8800)
            extra_intervals = list(sections(extra_anchors, extra_begin, extra_end, first_extra_form, speed))
            extra_pane = build_pane(extra_clips, second_dir)
            extra_cut = directory / 'followup.mp4'
            composite(extra_dashboard, extra_pane, extra_started, extra_begin, extra_intervals, extra_cut, second_dir, extra_samples)
            join([main_cut, extra_cut], output, directory)
            proof_time = probe(main_cut) + output_time(extra_intervals, extra_anchors['proof-view'])
        else:
            extra_intervals = []
            proof_time = output_time(intervals, anchors['proof-view'])
        chapters = [
            (output_time(intervals, begin), 4), (output_time(intervals, first_visible - 1800), 5),
            (output_time(intervals, anchors['initial-complete'] + 500), 4),
            (output_time(intervals, anchors.get('type-answers', anchors['initial-complete']) + 900), 5),
            (output_time(intervals, anchors.get('refill-posted', anchors['initial-complete']) + 1500), 4),
            (proof_time + .3, 5),
        ]
        if has_followup and extra_anchors.get('proof-replay'):
            queue_time = output_time(intervals, anchors['initial-complete'] + 500)
            replay_time = probe(main_cut) + output_time(extra_intervals, extra_anchors['queue-review'])
            chapters = [(output_time(intervals, begin), 4), (output_time(intervals, first_visible - 1800), 6),
                        (queue_time, 5), (replay_time, 6), (proof_time + .3, 6)]
        elif 'queue-review' in anchors:
            queue_time = probe(main_cut) + output_time(extra_intervals, extra_anchors['queue-review']) if has_followup else output_time(intervals, anchors['queue-review'])
            chapters = [(output_time(intervals, begin), 4),
                        (output_time(intervals, first_visible - 1800), 7),
                        (queue_time, 9), (proof_time + .3, 6)]
        highlights = []
        for index, (at, clip_duration) in enumerate(chapters):
            destination = directory / f'highlight-{index}.mp4'
            ffmpeg('-ss', f'{at:.3f}', '-i', output, '-t', clip_duration, *encode(), destination)
            highlights.append(destination)
        join(highlights, args.evidence / 'highlight.mp4', directory)
    stills = [('filling', output_time(intervals, first_visible)),
              ('approval-queue', queue_time + .8 if 'queue-review' in anchors else output_time(intervals, anchors['initial-complete'] + 1100)),
              ('proof-audit', proof_time + .8)]
    for name, at in stills:
        ffmpeg('-ss', f'{at:.3f}', '-i', output, '-frames:v', 1, args.evidence / (name + '.png'))
    receipt = {'videoSeconds': probe(output), 'highlightSeconds': probe(args.evidence / 'highlight.mp4'),
               'chapters': [{'from': start, 'to': stop, 'speed': rate, 'label': label,
                             **chapter_load(samples if stop <= end else extra_samples, start, stop)}
                            for start, stop, rate, label in intervals + extra_intervals]}
    (args.evidence / 'video-timeline.json').write_text(json.dumps(receipt, indent=2) + chr(10))


if __name__ == '__main__':
    main()
