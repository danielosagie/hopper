// Read the rendered scene. The browser worker never forwards task JS state or reward to the planner.
export function geometryScene() {
  const visible = node => node.getClientRects().length && getComputedStyle(node).visibility === 'visible';
  const box = node => {
    const { x, y, width, height } = node.getBoundingClientRect();
    return { x, y, width, height };
  };
  const svg = [...document.querySelectorAll('svg')].filter(visible).map(box);
  const shapes = [...document.querySelectorAll('svg circle, svg line, svg path, svg polyline, svg rect, svg polygon, svg ellipse, svg text')]
    .filter(visible).map(node => {
      const { tagName: tag } = node;
      const { fill, stroke } = getComputedStyle(node);
      const length = tag === 'path' ? node.getTotalLength() : 0;
      const points = tag === 'line' ? [[node.x1.baseVal.value, node.y1.baseVal.value], [node.x2.baseVal.value, node.y2.baseVal.value]] :
        tag === 'polyline' ? Array.from({ length: Math.min(33, node.points.numberOfItems) }, (_, index) => {
          const point = node.points.getItem(index);
          return [point.x, point.y];
        }) :
          length > 0 ? Array.from({ length: 33 }, (_, index) => {
            const point = node.getPointAtLength(length * index / 32);
            return [point.x, point.y];
          }) : [];
      const matrix = node.getScreenCTM();
      return { tag, fill, stroke, id: node.id, label: node.getAttribute('aria-label') || node.textContent.trim(), box: box(node),
        points: points.map(([x, y]) => {
          const projected = new DOMPoint(x, y).matrixTransform(matrix);
          return { x: projected.x, y: projected.y };
        }) };
    });
  for (const node of document.querySelectorAll('#area [draggable=true], #area [class*="shape"]')) {
    if (!visible(node) || node instanceof SVGElement) continue;
    const bounds = box(node);
    const style = getComputedStyle(node);
    const type = String(node.className).toLowerCase().match(/(?:circle|square|rectangle|triangle|ellipse)/)?.[0];
    const tag = { circle: 'circle', square: 'rect', rectangle: 'rect', triangle: 'polygon', ellipse: 'ellipse' }[type];
    if (tag) shapes.push({ tag, fill: style.backgroundColor, box: bounds, points: [] });
  }
  const controls = [...document.querySelectorAll('button, input[type=range], [role=slider], .cube, .cube-image.active')]
    .filter(visible).map(node => ({ tag: node.tagName.toLowerCase(), label: node.textContent.trim(), box: box(node), id: node.id,
      selector: node.matches('.cube-image.active') ? 'active-face' : node.matches('.cube') ? 'cube' : undefined,
      ...(node.matches('.cube') && { transform: node.style.transform }),
      ...(node.type === 'range' && { value: +node.value, min: +(node.min || 0), max: +(node.max || 100), step: +(node.step || 1) }),
      ...(node.getAttribute('role') === 'slider' && { value: +node.getAttribute('aria-valuenow'),
        min: +(node.getAttribute('aria-valuemin') ?? 0), max: +(node.getAttribute('aria-valuemax') ?? 100),
        step: 1, track: box(node.parentElement) }) }));
  const canvases = [...document.querySelectorAll('canvas')].filter(visible).map(node => {
    const result = { box: box(node), width: node.width, height: node.height };
    const context = result.width * result.height <= 160000 ? node.getContext('2d') : null;
    try {
      if (context) result.rgba = Array.from(context.getImageData(0, 0, node.width, node.height).data);
    } catch {}
    return result;
  });
  return { svg, shapes, controls, canvases };
}
