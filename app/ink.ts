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
type OutlineState = { previous?: Nib; segment?: InkSegment; ribbon?: Ribbon; completed: string };
type BufferedNib = Nib & { tip: Direction; timestamp: number };
// Keep near-semicircular caps stable when saved points are translated to a local origin.
const xy = (x: number, y: number) => `${x.toFixed(4)} ${y.toFixed(4)}`;
const dot = (a: Direction, b: Direction) => a.x * b.x + a.y * b.y;
const edge = (nib: Nib, tangent: Direction, side: number, along = 0) => xy(
  nib.x + side * nib.radius * tangent.y + along * tangent.x,
  nib.y - side * nib.radius * tangent.x + along * tangent.y,
);
const cap = (radius: number, end: string, large = false) => ` A ${xy(radius, radius)} 0 ${Number(large)} 1 ${end}`;
const closeRibbon = (ribbon: Ribbon) => `${ribbon.left}${cap(ribbon.endRadius, ribbon.endRight)}${ribbon.right}${cap(ribbon.startRadius, ribbon.startLeft)} Z `;

const nibCircle = ({ x, y, radius }: Nib) => {
  const radii = xy(radius, radius);
  const left = xy(x - radius, y);
  const right = xy(x + radius, y);
  return `M ${left} A ${radii} 0 1 1 ${right} A ${radii} 0 1 1 ${left} Z `;
};

function sweptNib(from: Nib, to: Nib, direction: Direction, length: number) {
  const slope = (from.radius - to.radius) / length;
  if (Math.abs(slope) >= 1) return nibCircle(slope > 0 ? from : to);

  // Connect the discs at their common external tangents, including pressure changes.
  const normal = Math.sqrt(1 - slope * slope);
  const left = edge(from, direction, normal, slope * from.radius);
  const right = edge(from, direction, -normal, slope * from.radius);
  const tipLeft = edge(to, direction, normal, slope * to.radius);
  const tipRight = edge(to, direction, -normal, slope * to.radius);
  if (left === right || tipLeft === tipRight) return nibCircle(slope > 0 ? from : to);
  return `M ${left} L ${tipLeft}${cap(to.radius, tipRight, slope < 0)} L ${right}${cap(from.radius, left, slope > 0)} Z `;
}

const stabilizationSamples = 8;
const stabilizationMs = (stabilizationSamples - 1) * 15;

function motionHistory(recent: Direction[], timed: readonly InkPoint[], output: Direction[]): Direction[] {
  // At low or uneven sample rates, interpolating across gaps would give extra
  // weight to a few samples. Use more of the time window as it fills in.
  const timeWeight = Math.min(1, Math.max(0, (timed.length - 5) / stabilizationSamples));
  if (!timeWeight || recent.length < output.length) return recent;
  const end = timed[timed.length - 1].timestamp;
  const start = Math.max(timed[0].timestamp, end - stabilizationMs);
  let segment = 0;
  // Fit the same time span whether a device sends few events or many coalesced samples.
  for (let index = 0; index < output.length; index++) {
    const time = start + (end - start) * index / (output.length - 1);
    while (segment < timed.length - 2 && timed[segment + 1].timestamp < time) segment++;
    const from = timed[segment];
    const to = timed[segment + 1];
    const fraction = (time - from.timestamp) / (to.timestamp - from.timestamp);
    const x = from.x + (to.x - from.x) * fraction;
    const y = from.y + (to.y - from.y) * fraction;
    output[index].x = recent[index].x + (x - recent[index].x) * timeWeight;
    output[index].y = recent[index].y + (y - recent[index].y) * timeWeight;
  }
  return output;
}

function isSharpTurn(points: readonly Direction[], point: Direction, zoom: number) {
  if (points.length < 3) return false;
  const last = points[points.length - 1];
  const middle = points[points.length - 2];
  const start = points[points.length - 3];
  const step = { x: point.x - last.x, y: point.y - last.y };
  const distance = Math.hypot(step.x, step.y);
  if (distance * zoom < 2.5) return false;
  const incoming = { x: last.x - middle.x, y: last.y - middle.y };
  const prior = { x: middle.x - start.x, y: middle.y - start.y };
  const incomingLength = Math.hypot(incoming.x, incoming.y);
  const priorLength = Math.hypot(prior.x, prior.y);
  return incomingLength > 0 && priorLength > 0 && dot(incoming, prior) > 0.93 * incomingLength * priorLength &&
    dot(step, incoming) < 0.5 * distance * incomingLength;
}

function curveSmoothingWeight(points: readonly Direction[]) {
  // A sequence of shallow turns in the same direction is real curvature.
  // Averaging it against a straight heading would pull the nib inside the curve.
  if (points.length < 6) return 1;
  const start = points.length - 6;
  let x = points[start + 1].x - points[start].x;
  let y = points[start + 1].y - points[start].y;
  let direction = 0;
  let shallowest = Infinity;
  for (let index = start + 2; index < points.length; index++) {
    const nextX = points[index].x - points[index - 1].x;
    const nextY = points[index].y - points[index - 1].y;
    const turn = x * nextY - y * nextX;
    const normalizedTurn = Math.abs(turn) / (Math.hypot(x, y) * Math.hypot(nextX, nextY));
    if (normalizedTurn <= 0.005 || normalizedTurn > 0.35 ||
        x * nextX + y * nextY <= 0 || turn * direction < 0) return 1;
    shallowest = Math.min(shallowest, normalizedTurn);
    direction = turn;
    x = nextX;
    y = nextY;
  }
  return Math.max(0, (0.02 - shallowest) / 0.015);
}

function estimateCurvature(points: readonly Direction[], zoom: number) {
  if (points.length < stabilizationSamples) return 0;
  const [start, , , early, late, , , end] = points;
  const first = { x: early.x - start.x, y: early.y - start.y };
  const last = { x: end.x - late.x, y: end.y - late.y };
  const firstLength = Math.hypot(first.x, first.y);
  const lastLength = Math.hypot(last.x, last.y);
  const separation = Math.hypot(end.x - start.x + late.x - early.x, end.y - start.y + late.y - early.y) / 2;
  if (Math.min(firstLength, lastLength, separation) * zoom <= 3) return 0;
  return (first.x * last.y - first.y * last.x) / (firstLength * lastLength * separation);
}

function stabilizeAcrossStroke(points: readonly Direction[], limit: number, curvature: number, weight: number): Direction | undefined {
  if (points.length < 4) return undefined;
  const count = points.length;
  const point = points[count - 1];
  const latest = points[count - 2];
  if (weight === 0) return point;
  let dx = 0, dy = 0, averageX = 0, averageY = 0, totalWeight = 0;
  // Fit a heading through the whole window so a single sideways step cannot steer it.
  for (let index = 0; index < count; index++) {
    const x = points[index].x - point.x;
    const y = points[index].y - point.y;
    const directionWeight = 2 * index - count + 1;
    const centerWeight = Math.min(index + 1, count - index);
    dx += x * directionWeight;
    dy += y * directionWeight;
    averageX += x * centerWeight;
    averageY += y * centerWeight;
    totalWeight += centerWeight;
  }
  const distance = Math.hypot(dx, dy);
  if (!distance || dx * (point.x - latest.x) + dy * (point.y - latest.y) <= 0) return undefined;

  // Average in the direction perpendicular to travel so the pen does not lag along the stroke.
  const normalX = -dy / distance;
  const normalY = dx / distance;
  const sideways = (averageX * normalX + averageY * normalY) / totalWeight;
  // A straight fit has a lateral offset on an arc even when the input is good.
  // Subtract the persistent bend before clamping the remaining jitter.
  const chordSquared = (point.x - points[0].x) ** 2 + (point.y - points[0].y) ** 2;
  const arcOffset = -curvature * chordSquared / 12;
  const drift = Math.sign(arcOffset) * Math.max(0, Math.abs(arcOffset) - 0.12 * limit);
  const correction = Math.max(-limit, Math.min(limit, sideways - drift)) * weight;
  return { x: point.x + normalX * correction, y: point.y + normalY * correction };
}

function settleNib(points: readonly BufferedNib[], index: number, zoom: number): Nib {
  const point = points[index];
  const before = points[index - 1], after = points[index + 1];
  if (!before || !after) return point;
  const incoming = { x: point.x - before.x, y: point.y - before.y };
  const outgoing = { x: after.x - point.x, y: after.y - point.y };
  const left = Math.hypot(incoming.x, incoming.y);
  const right = Math.hypot(outgoing.x, outgoing.y);
  if (Math.min(left, right) * zoom > 2.5 && dot(incoming, outgoing) < 0.5 * left * right) return point;

  const neighborSpan = Math.hypot(after.x - before.x, after.y - before.y);
  // A tiny chord is too sensitive to snapped coordinates to define a stable normal.
  const support = Math.max(0, Math.min(1, (neighborSpan * zoom - 1.1) / 0.7));
  const maxSpan = 30 / zoom;
  const inRange = (p: BufferedNib) => Math.abs(p.timestamp - point.timestamp) <= 45;
  if (!support || Math.max(left, right) > maxSpan || !inRange(before) || !inRange(after)) {
    return { ...point.tip, radius: point.radius };
  }
  let start = index - 1;
  let leftSpan = left;
  const offsets = [-left, 0, right];
  while (start > 0 && index - start < 3) {
    const current = points[start], earlier = points[start - 1];
    const span = leftSpan + Math.hypot(current.x - earlier.x, current.y - earlier.y);
    if (span > maxSpan || !inRange(earlier)) break;
    leftSpan = span;
    offsets.unshift(-span);
    start--;
  }
  const first = points[start];
  const dx = after.x - first.x, dy = after.y - first.y;
  const chord = Math.hypot(dx, dy);
  if (!chord) return point;
  const nx = -dy / chord, ny = dx / chord;

  // After the next point arrives, fit a local quadratic to retain curvature.
  // With only three samples, use a light correction from the adjacent chord.
  let correction = (-incoming.x * nx - incoming.y * ny) * right / (2 * (left + right));
  if (offsets.length > 3) {
    const span = Math.max(leftSpan, right);
    // Moments of normalized arc distance t, with and without the lateral height.
    let m0 = 0, m1 = 0, m2 = 0, m3 = 0, m4 = 0, b0 = 0, b1 = 0, b2 = 0;
    for (let offset = 0; offset < offsets.length; offset++) {
      const sample = points[start + offset];
      const t = offsets[offset] / span;
      const weight = 1 - 0.35 * Math.abs(t);
      const height = (sample.x - point.x) * nx + (sample.y - point.y) * ny;
      const t2 = t * t;
      m0 += weight;
      m1 += weight * t;
      m2 += weight * t2;
      m3 += weight * t2 * t;
      m4 += weight * t2 * t2;
      b0 += weight * height;
      b1 += weight * height * t;
      b2 += weight * height * t2;
    }
    // Solve for the intercept, which is the fitted offset at this sample.
    const c0 = m2 * m4 - m3 * m3;
    const c1 = m2 * m3 - m1 * m4;
    const c2 = m1 * m3 - m2 * m2;
    const determinant = m0 * c0 + m1 * c1 + m2 * c2;
    if (determinant > 1e-6) correction = (c0 * b0 + c1 * b1 + c2 * b2) / determinant;
  }
  const limit = Math.min(1.3 / zoom, point.radius * 0.85);
  correction = Math.max(-limit, Math.min(limit, correction));
  return {
    x: point.tip.x + (point.x + nx * correction - point.tip.x) * support,
    y: point.tip.y + (point.y + ny * correction - point.tip.y) * support,
    radius: point.radius,
  };
}

export class RoundInkPath {
  private readonly outline: RoundInkOutline;
  private readonly buffered: BufferedNib[] = [];
  private readonly recentPositions: Direction[] = [];
  private readonly timedPositions: InkPoint[] = [];
  private readonly motionWindow = Array.from({ length: stabilizationSamples }, () => ({ x: 0, y: 0 }));
  private count = 0;
  private pressure?: number;
  private curvature = 0;

  constructor(private readonly width: number, private readonly inputZoom?: number) {
    const zoom = inputZoom && inputZoom > 0 ? inputZoom : 1;
    const reversalSpacing = inputZoom && inputZoom > 0 ? Math.min(width * 0.6, 2.5 / zoom) : Math.min(width / 3, 1);
    this.outline = new RoundInkOutline(Math.min(width / 12, 0.5 / zoom), reversalSpacing);
  }

  update(points: readonly InkPoint[]) {
    const zoom = Math.max(0, this.inputZoom ?? 0);
    const samplingZoom = zoom > 0 ? zoom : 1;
    const maxTipLag = Math.min(0.35 / Math.max(1, samplingZoom), this.width / 8);
    for (; this.count < points.length; this.count++) {
      const point = points[this.count];
      const lastSample = points[this.count - 1];
      const elapsed = lastSample ? point.timestamp - lastSample.timestamp : 0;
      // A sample after a pause should not change the entire nib width at once.
      const pressureBlend = zoom > 0 && Number.isFinite(elapsed) && elapsed > 0
        ? 1 - Math.exp(-Math.min(elapsed, 24) / 55)
        : 0.25;
      const pressure = this.pressure === undefined ? point.pressure : this.pressure + (point.pressure - this.pressure) * pressureBlend;
      this.pressure = pressure;
      const moved = !lastSample || lastSample.x !== point.x || lastSample.y !== point.y;
      if (zoom > 0) this.rememberPosition(point, moved, zoom);
      if (!moved) continue;
      const before = this.buffered.at(-1)?.tip ?? this.outline.previous;
      const distance = before ? Math.hypot(point.x - before.x, point.y - before.y) : 0;
      const lag = distance > 0 ? Math.min(0.5, maxTipLag / distance) : 0;
      const radius = Math.max(0.01, this.width * (0.5 + 0.65 * (pressure - 0.5)));
      let stabilized: Direction | undefined;
      if (zoom > 0) {
        const history = motionHistory(this.recentPositions, this.timedPositions, this.motionWindow);
        this.curvature += (estimateCurvature(history, zoom) - this.curvature) * 0.19;
        stabilized = stabilizeAcrossStroke(
          history,
          Math.min(1.65 / zoom, radius * 0.9),
          this.curvature,
          curveSmoothingWeight(this.recentPositions),
        );
      }
      const nib: Nib = {
        x: stabilized?.x ?? (before ? point.x + (before.x - point.x) * lag : point.x),
        y: stabilized?.y ?? (before ? point.y + (before.y - point.y) * lag : point.y),
        radius,
      };
      if (!zoom) {
        this.outline.add(nib);
        continue;
      }
      this.buffered.push({ x: point.x, y: point.y, timestamp: point.timestamp, radius, tip: nib });
      if (this.buffered.length > 1) {
        this.outline.add(settleNib(this.buffered, this.buffered.length - 2, zoom));
        if (this.buffered.length > 4) this.buffered.shift();
      }
    }
    // Keep only the short tail provisional. The same tail renders before and after pen-up.
    const tip = this.buffered.at(-1);
    return this.outline.path(tip && { ...tip.tip, radius: tip.radius });
  }

  private rememberPosition(point: InkPoint, moved: boolean, zoom: number) {
    if (moved && isSharpTurn(this.recentPositions, point, zoom)) {
      this.recentPositions.length = 0;
      this.timedPositions.length = 0;
      this.curvature = 0;
    }
    if (moved) {
      if (this.recentPositions.length === stabilizationSamples) this.recentPositions.shift();
      this.recentPositions.push(point);
    }
    const timed = this.timedPositions;
    if (!Number.isFinite(point.timestamp)) { timed.length = 0; return; }
    const last = timed.at(-1);
    if (last && (point.timestamp < last.timestamp || point.timestamp - last.timestamp > stabilizationMs * 2)) timed.length = 0;
    if (timed.at(-1)?.timestamp === point.timestamp) timed[timed.length - 1] = point;
    else timed.push(point);
    const cutoff = point.timestamp - stabilizationMs;
    while (timed.length > 2 && (timed[1].timestamp <= cutoff || timed.length > 128)) timed.shift();
  }
}

class RoundInkOutline {
  private readonly state: OutlineState = { completed: '' };

  constructor(private readonly spacing: number, private readonly reversalSpacing: number) {}

  get previous() { return this.state.previous; }

  path(tip?: Nib) {
    const state = tip ? { ...this.state, ribbon: this.state.ribbon && { ...this.state.ribbon } } : this.state;
    if (tip) this.add(tip, state);
    if (state.ribbon) return state.completed + closeRibbon(state.ribbon);
    return state.completed || (state.previous ? nibCircle(state.previous) : '');
  }

  add(to: Nib, state = this.state) {
    const from = state.previous;
    if (!from) { state.previous = to; return; }
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const length = Math.hypot(dx, dy);
    if (!length || length < this.spacing) return;
    const direction = { x: dx / length, y: dy / length };
    let tangent = direction;
    const prior = state.segment;
    const turn = prior ? dot(prior.direction, direction) : 1;
    const reversing = prior && turn < -0.15 && dot(prior.tangent, direction) < 0;
    if (reversing && length < this.reversalSpacing) return;
    if (reversing && state.ribbon) {
      // Begin a new outline at an intentional cusp so the sides do not fold over each other.
      state.completed += closeRibbon(state.ribbon);
      state.ribbon = undefined;
    }
    const start = state.ribbon && prior ? prior.tangent : direction;
    if (prior && !reversing) {
      const weight = length / (prior.length + length);
      const x = turn > 0.5 ? direction.x + (direction.x - prior.direction.x) * weight : direction.x + start.x;
      const y = turn > 0.5 ? direction.y + (direction.y - prior.direction.y) * weight : direction.y + start.y;
      const magnitude = Math.hypot(x, y);
      tangent = { x: x / magnitude, y: y / magnitude };
    }
    const startOffset = from.radius * (direction.x * start.y - direction.y * start.x);
    const endOffset = to.radius * (direction.x * tangent.y - direction.y * tangent.x);
    if (Math.abs(endOffset - startOffset) > length) {
      // The inner rail would turn back on itself. A swept span keeps that bend filled.
      if (state.ribbon) state.completed += closeRibbon(state.ribbon);
      state.completed += sweptNib(from, to, direction, length);
      state.ribbon = undefined;
      state.segment = { direction, tangent: direction, length };
      state.previous = to;
      return;
    }
    if (!state.ribbon) {
      const startLeft = edge(from, start, 1);
      state.ribbon = { left: `M ${startLeft}`, right: '', startLeft, startRadius: from.radius, endRight: '', endRadius: 0 };
    }
    const handle = length / 3;
    const ribbon = state.ribbon;
    ribbon.left += ` C ${edge(from, start, 1, handle)} ${edge(to, tangent, 1, -handle)} ${edge(to, tangent, 1)}`;
    ribbon.right = ` C ${edge(to, tangent, -1, -handle)} ${edge(from, start, -1, handle)} ${edge(from, start, -1)}` + ribbon.right;
    ribbon.endRight = edge(to, tangent, -1);
    ribbon.endRadius = to.radius;
    state.segment = { direction, tangent, length };
    state.previous = to;
  }
}

export function roundInkPath(points: readonly InkPoint[], width: number, inputZoom?: number) {
  return new RoundInkPath(width, inputZoom).update(points);
}

export function strokePath(payload: InkPayload) {
  const width = payload.highlighter ? payload.width * 3.5 : payload.width;
  return payload.brush === 'round' ? roundInkPath(payload.points, width, payload.inputZoom) : inkPath(payload.points, width);
}

function segmentDistance(x: number, y: number, a: InkPoint, b: InkPoint) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / length)) : 0;
  return Math.hypot(x - a.x - t * dx, y - a.y - t * dy);
}

export function eraseInk(objects: CanvasObject[], x: number, y: number, radius: number, partial: boolean): CanvasObject[] {
  let result: CanvasObject[] | undefined;
  for (let i = 0; i < objects.length; i++) {
    const object = objects[i];
    if (object.type !== 'ink') { result?.push(object); continue; }
    const payload = object.payload as InkPayload;
    const localX = x - object.x;
    const localY = y - object.y;
    const reach = radius + payload.width / 2;
    if (localX < -reach || localY < -reach || localX > object.width + reach || localY > object.height + reach) {
      result?.push(object);
      continue;
    }
    const points = payload.points;
    const hit = points.some((point, index) => (index ? segmentDistance(localX, localY, points[index - 1], point) : Math.hypot(localX - point.x, localY - point.y)) < radius + payload.width / 2);
    if (!hit) { result?.push(object); continue; }
    result ??= objects.slice(0, i);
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
    segments.forEach((part, index) => result!.push({ ...object, id: index ? crypto.randomUUID() : object.id, payload: { ...payload, points: part } }));
  }
  return result ?? objects;
}

export function pointInPolygon(point: { x: number; y: number }, polygon: { x: number; y: number }[]) {
  let inside = false;
  for (let index = 0, previous = polygon.length - 1; index < polygon.length; previous = index++) {
    const a = polygon[index]; const b = polygon[previous];
    if ((a.y > point.y) !== (b.y > point.y) && point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
