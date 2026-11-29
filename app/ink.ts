import getStroke from 'perfect-freehand';
import type { CanvasObject, InkPayload, InkPoint } from './types';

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

type Nib = { x: number; y: number; pressure: number; radius: number };
type Direction = { x: number; y: number };
const xy = (x: number, y: number) => `${x.toFixed(3)} ${y.toFixed(3)}`;
const nibCircle = ({ x, y, radius }: Nib) => {
  const radii = xy(radius, radius);
  const left = xy(x - radius, y);
  const right = xy(x + radius, y);
  return `M ${left} A ${radii} 0 1 1 ${right} A ${radii} 0 1 1 ${left} Z `;
};

function stabilizeAcrossStroke(points: readonly InkPoint[], index: number, limit: number): Direction | undefined {
  if (index < 3) return undefined;
  const anchor = points[index - 3];
  const beforeLatest = points[index - 2];
  const latest = points[index - 1];
  const point = points[index];
  const dx = (point.x - beforeLatest.x) + (latest.x - anchor.x);
  const dy = (point.y - beforeLatest.y) + (latest.y - anchor.y);
  const distance = Math.hypot(dx, dy);
  if (!distance || dx * (point.x - latest.x) + dy * (point.y - latest.y) <= 0) return undefined;

  // Average in the direction perpendicular to travel so the pen does not lag along the stroke.
  const normalX = -dy / distance;
  const normalY = dx / distance;
  const averageX = ((anchor.x - point.x) + 3 * (beforeLatest.x - point.x) + 3 * (latest.x - point.x)) / 8;
  const averageY = ((anchor.y - point.y) + 3 * (beforeLatest.y - point.y) + 3 * (latest.y - point.y)) / 8;
  const correction = Math.max(-limit, Math.min(limit, averageX * normalX + averageY * normalY));
  return { x: point.x + normalX * correction, y: point.y + normalY * correction };
}

export class RoundInkPath {
  private previous?: Nib;
  private direction?: Direction;
  private path = '';
  private count = 0;

  constructor(private readonly width: number, private readonly inputZoom?: number) {}

  update(points: readonly InkPoint[]) {
    const maxTipLag = Math.min(0.35, this.width / 8);
    const zoom = this.inputZoom ?? 0;
    const correctionLimit = zoom > 0 && zoom < 2 ? Math.min(0.9 / zoom, this.width / 3) * Math.min(1, 2 - zoom) : 0;
    for (; this.count < points.length; this.count++) {
      const point = points[this.count];
      const before = this.previous;
      const distance = before ? Math.hypot(point.x - before.x, point.y - before.y) : 0;
      const lag = distance > 0 ? Math.min(0.5, maxTipLag / distance) : 0;
      const stabilized = correctionLimit > 0 ? stabilizeAcrossStroke(points, this.count, correctionLimit) : undefined;
      const pressure = before ? (3 * before.pressure + point.pressure) / 4 : point.pressure;
      const nib: Nib = {
        x: stabilized?.x ?? (before ? point.x + (before.x - point.x) * lag : point.x),
        y: stabilized?.y ?? (before ? point.y + (before.y - point.y) * lag : point.y),
        pressure,
        radius: Math.max(0.01, this.width * (0.5 + 0.65 * (pressure - 0.5))),
      };
      this.previous = nib;
      if (before && before.x === nib.x && before.y === nib.y && before.radius >= nib.radius) continue;
      if (before) {
        const dx = nib.x - before.x;
        const dy = nib.y - before.y;
        const length = Math.hypot(dx, dy);
        if (length > 0) {
          const direction = { x: dx / length, y: dy / length };
          const turn = this.direction && this.direction.x * direction.x + this.direction.y * direction.y;
          let start = before;
          // Use the incoming tangent for the bend, without moving either sampled endpoint.
          if (this.direction && turn !== undefined && turn > 0.35 && turn < 0.995 && length > 1.5) {
            for (const t of [1 / 3, 2 / 3]) {
              const bend = t * (1 - t) ** 2 * length;
              const mid = {
                x: before.x + dx * t + (this.direction.x - direction.x) * bend,
                y: before.y + dy * t + (this.direction.y - direction.y) * bend,
                radius: before.radius + (nib.radius - before.radius) * t,
                pressure,
              };
              this.path += nibConnection(start, mid) + nibCircle(mid);
              start = mid;
            }
          }
          this.path += nibConnection(start, nib);
          if (length >= 0.25) this.direction = direction;
        }
      }
      this.path += nibCircle(nib);
    }
    return this.path;
  }
}

function nibConnection(from: Nib, to: Nib) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const distance = Math.hypot(dx, dy);
  const radiusChange = from.radius - to.radius;
  if (distance <= Math.abs(radiusChange)) return '';
  // Join the two circles at their outer tangents, with the same winding as the caps.
  const slope = radiusChange / distance;
  const normal = Math.sqrt(1 - slope * slope);
  const ax = (dx * slope + dy * normal) / distance;
  const ay = (dy * slope - dx * normal) / distance;
  const bx = (dx * slope - dy * normal) / distance;
  const by = (dy * slope + dx * normal) / distance;
  return [
    `M ${xy(from.x + ax * from.radius, from.y + ay * from.radius)}`,
    `L ${xy(to.x + ax * to.radius, to.y + ay * to.radius)}`,
    `L ${xy(to.x + bx * to.radius, to.y + by * to.radius)}`,
    `L ${xy(from.x + bx * from.radius, from.y + by * from.radius)} Z `,
  ].join(' ');
}

export function roundInkPath(points: readonly InkPoint[], width: number, inputZoom?: number) {
  return new RoundInkPath(width, inputZoom).update(points);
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
    const payload = object.payload as InkPayload;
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
