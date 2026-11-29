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
type InkSegment = { direction: Direction; tangent: Direction; length: number };
const xy = (x: number, y: number) => `${x.toFixed(3)} ${y.toFixed(3)}`;
const dot = (a: Direction, b: Direction) => a.x * b.x + a.y * b.y;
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
  private segment?: InkSegment;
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
      if (before) this.connect(before, nib);
      this.path += nibCircle(nib);
    }
    return this.path;
  }

  private connect(from: Nib, to: Nib) {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const length = Math.hypot(dx, dy);
    if (length === 0) return;
    const direction = { x: dx / length, y: dy / length };
    let tangent = direction;
    const prior = this.segment;
    const turn = prior ? dot(prior.direction, direction) : 1;
    const incoming = prior ? dot(prior.tangent, direction) : 1;
    if (prior && length >= 0.25 && turn > 0.5 && incoming > 0.5 &&
      Math.abs(from.radius - to.radius) < length / 2 && Math.min(turn, incoming) < 0.99995) {
      // Continue the previous tangent and estimate the next one from the most recent turn.
      const weight = length / (prior.length + length);
      const x = direction.x + (direction.x - prior.direction.x) * weight;
      const y = direction.y + (direction.y - prior.direction.y) * weight;
      const magnitude = Math.hypot(x, y);
      tangent = { x: x / magnitude, y: y / magnitude };
      this.path += curvedNibConnection(from, to, prior.tangent, tangent, length / 3);
    } else {
      this.path += straightNibConnection(from, to, direction, length);
    }
    if (length >= 0.25) this.segment = { direction, tangent, length };
  }
}

function curvedNibConnection(from: Nib, to: Nib, start: Direction, end: Direction, handle: number) {
  const edge = (nib: Nib, tangent: Direction, side: number, along = 0) => xy(
    nib.x + side * nib.radius * tangent.y + along * tangent.x,
    nib.y - side * nib.radius * tangent.x + along * tangent.y,
  );
  return [
    `M ${edge(from, start, 1)}`,
    `C ${edge(from, start, 1, handle)} ${edge(to, end, 1, -handle)} ${edge(to, end, 1)}`,
    `L ${edge(to, end, -1)}`,
    `C ${edge(to, end, -1, -handle)} ${edge(from, start, -1, handle)} ${edge(from, start, -1)} Z `,
  ].join(' ');
}

function straightNibConnection(from: Nib, to: Nib, direction: Direction, distance: number) {
  const radiusChange = from.radius - to.radius;
  if (distance <= Math.abs(radiusChange)) return '';
  // Join the two circles at their outer tangents, with the same winding as the caps.
  const slope = radiusChange / distance;
  const normal = Math.sqrt(1 - slope * slope);
  const ax = direction.x * slope + direction.y * normal;
  const ay = direction.y * slope - direction.x * normal;
  const bx = direction.x * slope - direction.y * normal;
  const by = direction.y * slope + direction.x * normal;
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
