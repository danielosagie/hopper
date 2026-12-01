import { bisect, canvasPoint, centerOf, circlePath, distance, midpoint, pixelComponents } from '../../src/geometry.mjs';

const click = box => ({ op: 'click', at: centerOf(box) });
const drag = (at, to) => ({ op: 'drag', at, to });
const shapeNames = { circle: 'circle', square: 'rect', rectangle: 'rect', triangle: 'polygon', ellipse: 'ellipse' };
const colors = { red: [255,0,0], blue: [0,0,255], green: [0,128,0], yellow: [255,255,0], purple: [128,0,128],
  orange: [255,165,0], black: [0,0,0], white: [255,255,255] };
const wrapAngle = angle => ((angle + 180) % 360 + 360) % 360 - 180;
const cubeHeadings = { 2: 0, 3: -90, 4: 180, 5: 90 };

function similarity(rgb, target) {
  const sum = rgb.reduce((total, value, index) => total + (value - target[index]) ** 2, 0);
  return Math.sqrt(sum);
}

function coloredShape(shapes, name, color) {
  const compatible = shapes.filter(shape => shape.tag === shapeNames[name] && shape.box.width && shape.box.height);
  const target = colors[color];
  if (!target && compatible.length === 1) return compatible[0];
  if (!target) return;
  const sorted = compatible.map(shape => ({ shape, error: similarity(
    shape.fill.match(/\d+/g)?.slice(0, 3).map(Number) ?? [Infinity, Infinity, Infinity], target) }))
    .sort((a, b) => a.error - b.error);
  if (sorted.length && sorted[0].error < 160 && sorted[0].error !== sorted[1]?.error) return sorted[0].shape;
}

function measuredAngle(shapes) {
  const segments = shapes.map(shape => shape.points).filter(points => points.length === 2 &&
    distance(points[0], points[1]) > 10);
  for (const [index, first] of segments.entries()) {
    for (const second of segments.slice(index + 1)) {
      for (const a of [0, 1]) {
        for (const b of [0, 1]) {
          if (distance(first[a], second[b]) >= 2) continue;
          const origin = midpoint(first[a], second[b]);
          return [origin, bisect(origin, first[1 - a], second[1 - b], Math.min(
            distance(origin, first[1 - a]), distance(origin, second[1 - b])) * .7)];
        }
      }
    }
  }
  for (const { points } of shapes) {
    if (points.length < 3) continue;
    const first = points[0], last = points.at(-1), chord = distance(first, last);
    if (chord < 10) continue;
    const deviation = point => Math.abs((last.x - first.x) * (first.y - point.y) -
      (first.x - point.x) * (last.y - first.y)) / chord;
    const corner = points.slice(1, -1).reduce((max, point) => deviation(point) > deviation(max) ? point : max, first);
    if (deviation(corner) < 8) continue;
    return [corner, bisect(corner, first, last, Math.min(distance(corner, first), distance(corner, last)) * .7)];
  }
}

function paintedMarkers(canvases) {
  for (const canvas of canvases.filter(canvas => canvas.rgba)) {
    const components = pixelComponents(canvas, (r, g, b, a) => a > 230 &&
      Math.max(r, g, b) - Math.min(r, g, b) > 110).filter(part => part.count > 8 && part.count < 300);
    if (components.length === 2) return components.map(part => canvasPoint(canvas.box, canvas, part));
  }
}

export function geometryPlan(instruction, scene, attempt = 0, previous) {
  const { shapes, svg, controls } = scene;
  const query = instruction.toLowerCase();
  const submit = controls.find(control => /^submit$/i.test(control.label));
  const finish = actions => submit ? [...actions, click(submit.box)] : actions;
  const cube = controls.find(control => control.selector === 'cube' && control.transform);
  const requestedFace = /"([1-6])" is the active side/.exec(query)?.[1];
  if (cube && requestedFace) {
    if (controls.find(control => control.selector === 'active-face')?.label === requestedFace) return finish([]);
    const pose = /rotateX\((-?[\d.]+)deg\) rotateY\((-?[\d.]+)deg\)/.exec(cube.transform);
    if (pose && attempt < 5) {
      const [, pitch, yaw] = pose.map(Number);
      const desiredPitch = requestedFace === '1' ? -90 : requestedFace === '6' ? 90 : 0;
      const dy = wrapAngle(pitch - desiredPitch) / 2.7;
      const dx = Math.abs(dy) > 13 || desiredPitch ? 0 : wrapAngle(cubeHeadings[requestedFace] - yaw) / 2.7;
      const at = centerOf(cube.box);
      if (Math.hypot(dx, dy) >= 4) return [{ op: 'drag', at, to: { x: at.x + dx, y: at.y + dy } }];
    }
  }
  if (/draw a circle centered/.test(query)) {
    const marker = shapes.find(shape => shape.tag === 'circle' && shape.box.width < 15);
    if (!marker || !svg.length) return;
    const center = centerOf(marker.box);
    const bounds = svg[0];
    const radius = Math.min(26, center.x - bounds.x - 2, center.y - bounds.y - 2,
      bounds.x + bounds.width - center.x - 2, bounds.y + bounds.height - center.y - 2);
    if (radius >= 8) return finish([{ op: 'pointerPath', points: circlePath(center, radius) }]);
  }
  if (/center of the circle/.test(query)) {
    const circles = shapes.filter(shape => shape.tag === 'circle');
    if (circles.length === 1) return [click(circles[0].box)];
    const marker = circles.find(shape => shape.box.width < 10);
    const target = circles.find(shape => shape.box.width > 20);
    if (marker && target && previous?.at) {
      const source = centerOf(marker.box), end = centerOf(target.box);
      if (distance(source, end) > 1 && attempt < 3) return [{ op: 'click',
        at: { x: previous.at.x + end.x - source.x, y: previous.at.y + end.y - source.y } }];
      return finish([]);
    }
  }
  if (/\bmidpoint\b/.test(query)) {
    const circles = shapes.filter(shape => shape.tag === 'circle');
    const line = shapes.find(shape => shape.tag === 'line' && shape.points.length === 2);
    const ends = circles.length === 2 ? circles.map(shape => centerOf(shape.box)) : line?.points ?? paintedMarkers(scene.canvases);
    if (ends) return finish([{ op: 'click', at: midpoint(...ends) }]);
  }
  if (/\bbisect\b/.test(query)) {
    const angle = measuredAngle(shapes);
    if (angle) return finish([drag(...angle)]);
  }
  const shape = '(?:(red|blue|green|yellow|purple|orange|black|white) )?(circle|square|rectangle|triangle|ellipse)';
  const target = new RegExp('drag (?:the )?' + shape + '.*?(?:onto|into|to) (?:the )?' + shape).exec(query);
  if (target) {
    const from = coloredShape(shapes, target[2], target[1]);
    const to = coloredShape(shapes, target[4], target[3]);
    if (from && to && from !== to) return finish([drag(centerOf(from.box), centerOf(to.box))]);
  }
  const slider = controls.find(control => Number.isFinite(control.step));
  const value = /(?:slider|value)\D*(-?\d+(?:\.\d+)?)/.exec(query)?.[1];
  if (slider && value !== undefined && +value >= slider.min && +value <= slider.max) {
    const track = slider.track ?? slider.box;
    const at = centerOf(track);
    const span = Math.max(1, track.width - Math.min(16, slider.box.height));
    at.x += span * ((+value - slider.min) / (slider.max - slider.min) - 0.5);
    return finish([{ op: 'click', at }]);
  }
}
