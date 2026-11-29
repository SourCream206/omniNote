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

type Nib = { x: number; y: number; radius: number };
type Direction = { x: number; y: number };
type InkSegment = { direction: Direction; tangent: Direction; length: number };
type Ribbon = { left: string; right: string; startLeft: string; startRadius: number; endRight: string; endRadius: number };
const xy = (x: number, y: number) => `${x.toFixed(3)} ${y.toFixed(3)}`;
const dot = (a: Direction, b: Direction) => a.x * b.x + a.y * b.y;
const edge = (nib: Nib, tangent: Direction, side: number, along = 0) => xy(
  nib.x + side * nib.radius * tangent.y + along * tangent.x,
  nib.y - side * nib.radius * tangent.x + along * tangent.y,
);
const cap = (radius: number, end: string) => ` A ${xy(radius, radius)} 0 0 1 ${end}`;
const closeRibbon = (ribbon: Ribbon) => `${ribbon.left}${cap(ribbon.endRadius, ribbon.endRight)}${ribbon.right}${cap(ribbon.startRadius, ribbon.startLeft)} Z `;

const nibCircle = ({ x, y, radius }: Nib) => {
  const radii = xy(radius, radius);
  const left = xy(x - radius, y);
  const right = xy(x + radius, y);
  return `M ${left} A ${radii} 0 1 1 ${right} A ${radii} 0 1 1 ${left} Z `;
};

function stabilizeAcrossStroke(points: readonly InkPoint[], limit: number): Direction | undefined {
  if (points.length < 4) return undefined;
  const [anchor, beforeLatest, latest, point] = points;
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
  private ribbon?: Ribbon;
  private completed = '';
  private readonly recentPositions: InkPoint[] = [];
  private count = 0;
  private pressure?: number;

  constructor(private readonly width: number, private readonly inputZoom?: number) {}

  update(points: readonly InkPoint[]) {
    const maxTipLag = Math.min(0.35, this.width / 8);
    const zoom = this.inputZoom ?? 0;
    const correctionLimit = zoom > 0 && zoom < 2 ? Math.min(0.9 / zoom, this.width / 3) * Math.min(1, 2 - zoom) : 0;
    const samplingZoom = zoom > 0 ? zoom : 1;
    const spacing = Math.min(this.width / 12, 0.5 / samplingZoom);
    const reversalSpacing = Math.min(this.width / 3, 1 / samplingZoom);
    for (; this.count < points.length; this.count++) {
      const point = points[this.count];
      const lastSample = points[this.count - 1];
      const pressure = this.pressure === undefined ? point.pressure : (3 * this.pressure + point.pressure) / 4;
      this.pressure = pressure;
      if (lastSample?.x === point.x && lastSample.y === point.y) continue;
      const before = this.previous;
      const distance = before ? Math.hypot(point.x - before.x, point.y - before.y) : 0;
      const lag = distance > 0 ? Math.min(0.5, maxTipLag / distance) : 0;
      let stabilized: Direction | undefined;
      if (correctionLimit > 0) {
        if (this.recentPositions.length === 4) this.recentPositions.shift();
        this.recentPositions.push(point);
        stabilized = stabilizeAcrossStroke(this.recentPositions, correctionLimit);
      }
      const nib: Nib = {
        x: stabilized?.x ?? (before ? point.x + (before.x - point.x) * lag : point.x),
        y: stabilized?.y ?? (before ? point.y + (before.y - point.y) * lag : point.y),
        radius: Math.max(0.01, this.width * (0.5 + 0.65 * (pressure - 0.5))),
      };
      if (!before || this.connect(before, nib, spacing, reversalSpacing)) this.previous = nib;
    }
    if (this.ribbon) return this.completed + closeRibbon(this.ribbon);
    return this.previous ? nibCircle(this.previous) : '';
  }

  private connect(from: Nib, to: Nib, spacing: number, reversalSpacing: number) {
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const length = Math.hypot(dx, dy);
    if (!length || length < spacing) return false;
    const direction = { x: dx / length, y: dy / length };
    let tangent = direction;
    const prior = this.segment;
    const turn = prior ? dot(prior.direction, direction) : 1;
    const reversing = prior && turn < -0.15 && dot(prior.tangent, direction) < 0;
    if (reversing && length < reversalSpacing) return false;
    if (reversing && this.ribbon) {
      // Begin a new outline at an intentional cusp so the sides do not fold over each other.
      this.completed += closeRibbon(this.ribbon);
      this.ribbon = undefined;
    }
    const start = this.ribbon && prior ? prior.tangent : direction;
    if (prior && !reversing) {
      const weight = length / (prior.length + length);
      const x = turn > 0.5 ? direction.x + (direction.x - prior.direction.x) * weight : direction.x + start.x;
      const y = turn > 0.5 ? direction.y + (direction.y - prior.direction.y) * weight : direction.y + start.y;
      const magnitude = Math.hypot(x, y);
      tangent = { x: x / magnitude, y: y / magnitude };
    }
    if (!this.ribbon) {
      const startLeft = edge(from, start, 1);
      this.ribbon = { left: `M ${startLeft}`, right: '', startLeft, startRadius: from.radius, endRight: '', endRadius: 0 };
    }
    const handle = length / 3;
    const ribbon = this.ribbon;
    ribbon.left += ` C ${edge(from, start, 1, handle)} ${edge(to, tangent, 1, -handle)} ${edge(to, tangent, 1)}`;
    ribbon.right = ` C ${edge(to, tangent, -1, -handle)} ${edge(from, start, -1, handle)} ${edge(from, start, -1)}` + ribbon.right;
    ribbon.endRight = edge(to, tangent, -1);
    ribbon.endRadius = to.radius;
    this.segment = { direction, tangent, length };
    return true;
  }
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
