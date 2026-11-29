import getStroke from 'perfect-freehand';
import type { CanvasObject, InkPoint } from './types';

export function inkPath(points: InkPoint[], width: number) {
  if (!points.length) return '';
  const lastIndex = points.length - 1;
  // Smooth sample jitter before building the outline, while keeping the pen tip in place.
  const samples = points.map((point, index) => {
    const before = points[Math.max(0, index - 1)];
    const after = points[Math.min(lastIndex, index + 1)];
    const endpoint = index === 0 || index === lastIndex;
    return [
      endpoint ? point.x : (before.x + 2 * point.x + after.x) / 4,
      endpoint ? point.y : (before.y + 2 * point.y + after.y) / 4,
      (before.pressure + 2 * point.pressure + after.pressure) / 4,
    ];
  });
  const outline = getStroke(samples, {
    size: width, thinning: 0.65, smoothing: 0.5, streamline: 0.45,
    simulatePressure: false, last: true, start: { cap: true }, end: { cap: true },
  });
  if (!outline.length) return '';
  const last = outline[outline.length - 1];
  const first = outline[0];
  const d = [`M ${(last[0] + first[0]) / 2} ${(last[1] + first[1]) / 2}`];
  for (let index = 0; index < outline.length; index++) {
    const current = outline[index];
    const next = outline[(index + 1) % outline.length];
    d.push(`Q ${current[0]} ${current[1]} ${(current[0] + next[0]) / 2} ${(current[1] + next[1]) / 2}`);
  }
  d.push('Z');
  return d.join(' ');
}

function segmentDistance(x: number, y: number, a: InkPoint, b: InkPoint) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / length)) : 0;
  return Math.hypot(x - a.x - t * dx, y - a.y - t * dy);
}

export function eraseInk(objects: CanvasObject[], x: number, y: number, radius: number, partial: boolean): CanvasObject[] {
  const result: CanvasObject[] = [];
  for (const object of objects) {
    if (object.type !== 'ink') { result.push(object); continue; }
    const payload = object.payload as { points: InkPoint[]; width: number; color: string; highlighter: boolean };
    const localX = x - object.x;
    const localY = y - object.y;
    const points = payload.points;
    const hit = points.some((point, index) => (index ? segmentDistance(localX, localY, points[index - 1], point) : Math.hypot(localX - point.x, localY - point.y)) < radius + payload.width / 2);
    if (!hit) { result.push(object); continue; }
    if (!partial) continue;
    let run: InkPoint[] = [];
    const segments: InkPoint[][] = [];
    for (let index = 0; index < points.length; index++) {
      const point = points[index];
      const near = Math.hypot(localX - point.x, localY - point.y) < radius + payload.width / 2
        || (index > 0 && segmentDistance(localX, localY, points[index - 1], point) < radius + payload.width / 2);
      if (near) {
        if (run.length > 1) segments.push(run);
        run = [];
      } else run.push(point);
    }
    if (run.length > 1) segments.push(run);
    segments.forEach((part, index) => result.push({ ...object, id: index ? crypto.randomUUID() : object.id, payload: { ...payload, points: part } }));
  }
  return result;
}

export function pointInPolygon(point: { x: number; y: number }, polygon: { x: number; y: number }[]) {
  let inside = false;
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index++) {
    const a = polygon[index]; const b = polygon[previous];
    if ((a.y > point.y) !== (b.y > point.y) && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
