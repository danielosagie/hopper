import { execFile } from 'node:child_process';

export function visualRows(tsv, { x, y, width, height }, nextId) {
  const rows = [];
  for (const line of tsv.split('\n')) {
    const [level, , , , , , left, top, w, h, confidence, ...text] = line.split('\t');
    const label = text.join(' ').trim().slice(0, 100);
    const certainty = Number(confidence);
    if (level !== '5' || !label || !Number.isFinite(certainty) || certainty < 58) continue;
    const [dx, dy, boxWidth, boxHeight] = [left, top, w, h].map(Number);
    if (![dx, dy, boxWidth, boxHeight].every(Number.isSafeInteger) || dx < 0 || dy < 0 ||
        boxWidth < 1 || boxHeight < 1 || dx + boxWidth > width || dy + boxHeight > height) continue;
    const bounds = { x: x + dx, y: y + dy, width: boxWidth, height: boxHeight };
    const at = { x: bounds.x + Math.floor(boxWidth / 2), y: bounds.y + Math.floor(boxHeight / 2) };
    rows.push({ id: nextId(label, bounds), role: 'vision', label, actions: ['click'], at, bounds });
    if (rows.length === 64) break;
  }
  return rows;
}

export async function readVisualRows(shot, nextId) {
  const tsv = await new Promise((resolve, reject) => {
    const child = execFile('tesseract', ['stdin', 'stdout', '--psm', '11', 'tsv'],
      { timeout: 6500, maxBuffer: 256 * 1024 },
      (error, stdout) => error ? reject(Error('Text detection is unavailable for this crop.')) : resolve(stdout));
    child.stdin.on('error', () => {});
    child.stdin.end(Buffer.from(shot.image, 'base64'));
  });
  return visualRows(tsv, shot, nextId);
}
