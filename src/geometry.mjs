export const centerOf = box => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
export const midpoint = (first, second) => ({ x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 });
export const distance = (first, second) => Math.hypot(first.x - second.x, first.y - second.y);

export function bisect(vertex, first, second, length) {
  const a = distance(vertex, first), b = distance(vertex, second);
  if (!a || !b) throw Error('Both rays need nonzero length.');
  const x = (first.x - vertex.x) / a + (second.x - vertex.x) / b;
  const y = (first.y - vertex.y) / a + (second.y - vertex.y) / b;
  const magnitude = Math.hypot(x, y);
  if (magnitude < 1e-8) throw Error('The two rays do not give a unique interior bisector.');
  return { x: vertex.x + length * x / magnitude, y: vertex.y + length * y / magnitude };
}

export function circlePath(center, radius, segments = 32) {
  if (!(radius > 0) || !Number.isInteger(segments) || segments < 8 || segments > 64) throw Error('Invalid circle path.');
  return Array.from({ length: segments + 1 }, (_, index) => {
    const angle = 2 * Math.PI * index / segments;
    return { x: center.x + radius * Math.cos(angle), y: center.y + radius * Math.sin(angle) };
  });
}

export function canvasPoint(box, pixels, point) {
  if (!box.width || !box.height || !pixels.width || !pixels.height) throw Error('Invalid canvas dimensions.');
  return { x: box.x + (point.x + 0.5) * box.width / pixels.width,
    y: box.y + (point.y + 0.5) * box.height / pixels.height };
}

export function canvasGridPoint(box, cell) {
  const { columns, rows, col, row } = cell ?? {};
  if (![columns, rows, col, row].every(Number.isInteger) || columns < 1 || rows < 1 ||
      columns > 60 || rows > 60 || col < 0 || col >= columns || row < 0 || row >= rows) {
    throw Error('Invalid measured canvas target.');
  }
  return { x: box.x + (col + 0.5) * box.width / columns,
    y: box.y + (row + 0.5) * box.height / rows };
}

export function pixelComponents({ width, height, rgba }, matches) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || rgba.length !== width * height * 4) {
    throw Error('Invalid RGBA image.');
  }
  const pixels = new Uint8Array(width * height);
  for (let index = 0; index < pixels.length; index++) {
    const offset = index * 4;
    pixels[index] = Number(Boolean(matches(rgba[offset], rgba[offset + 1], rgba[offset + 2], rgba[offset + 3])));
  }
  const components = [];
  for (let index = 0; index < pixels.length; index++) {
    if (!pixels[index]) continue;
    const pending = [index];
    pixels[index] = 0;
    let count = 0, sumX = 0, sumY = 0, left = width, right = 0, top = height, bottom = 0;
    while (pending.length) {
      const current = pending.pop(), x = current % width, y = Math.floor(current / width);
      count++;
      sumX += x;
      sumY += y;
      left = Math.min(left, x);
      top = Math.min(top, y);
      right = Math.max(right, x);
      bottom = Math.max(bottom, y);
      const neighbors = [x > 0 && current - 1, x + 1 < width && current + 1,
        y > 0 && current - width, y + 1 < height && current + width];
      for (const next of neighbors) {
        if (next === false || !pixels[next]) continue;
        pixels[next] = 0;
        pending.push(next);
      }
    }
    components.push({ count, x: sumX / count, y: sumY / count, left, top, right, bottom });
  }
  return components;
}
