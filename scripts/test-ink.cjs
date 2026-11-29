const assert = require('node:assert/strict');
const { inkPath, roundInkPath, RoundInkPath } = require('../.tools/test-build/ink.js');

const point = (x, y) => ({ x, y, pressure: 0.5, tiltX: 0, tiltY: 0, timestamp: 0 });
const points = [point(0, 0), point(100, 0)];
const path = inkPath(points, 8);
const coordinates = [...path.matchAll(/(?:M|Q)\s+(-?[\d.]+)\s+(-?[\d.]+)/g)].map((match) => Number(match[1]));

assert.ok(Math.max(...coordinates) >= 99, 'the ink tip must reach the latest pointer position');

assert.equal(path.split(' ').slice(1, 3).join(' '), path.split(' ').slice(-3, -1).join(' '), 'the last curve must meet the first point without a straight seam');

const shaky = Array.from({ length: 50 }, (_, index) => {
  const interior = index > 0 && index < 49;
  return { ...point(index * 0.55, interior ? (index % 2 ? 0.68 : -0.68) : 0), pressure: index % 2 ? 0.55 : 0.35 };
});
const edge = [...inkPath(shaky, 4).matchAll(/Q (\S+) (\S+)/g)]
  .map(([, x, y]) => [Number(x), Math.abs(Number(y))])
  .filter(([x]) => x > 5 && x < 22);
assert.ok(edge.length >= 6 && edge.every(([, y]) => y >= 1.55 && y <= 2.2), 'small sample reversals and pressure jitter must not cut notches into a slow stroke');

const curve = [point(50, 40), point(75, 45), point(90, 80), point(120, 70)];
const numbers = (value) => [...value.matchAll(/-?\d+(?:\.\d+)?(?:e[-+]?\d+)?/gi)].map((match) => Number(match[0]));
function circularArc(from, [radius, , , large, , x, y]) {
  const dx = x - from[0], dy = y - from[1];
  const chord = Math.hypot(dx, dy);
  const offset = (large ? -1 : 1) * Math.sqrt(Math.max(0, (radius / chord) ** 2 - 0.25));
  const center = [(from[0] + x) / 2 - dy * offset, (from[1] + y) / 2 + dx * offset];
  const angle = (point) => Math.atan2(point[1] - center[1], point[0] - center[0]);
  const start = angle(from);
  const sweep = (angle([x, y]) - start + 2 * Math.PI) % (2 * Math.PI);
  return { center, radius: Math.max(radius, chord / 2), start, sweep, end: [x, y] };
}

function inkContains(path, x, y) {
  let winding = 0;
  let start, previous;
  function visit(next) {
    const [ax, ay] = previous, [bx, by] = next;
    if ((ay > y) !== (by > y) && ax + (bx - ax) * (y - ay) / (by - ay) > x) {
      winding += by > ay ? 1 : -1;
    }
    previous = next;
  }
  for (const [, command, args] of path.matchAll(/([MLCAZ])([^MLCAZ]*)/g)) {
    const coordinates = numbers(args);
    const origin = previous;
    if (command === 'M') start = previous = coordinates;
    if (command === 'Z') visit(start);
    if (command === 'L') visit(coordinates);
    if (command === 'C') {
      for (let step = 1; step <= 12; step++) {
        const t = step / 12, s = 1 - t;
        visit(origin.map((value, i) => s ** 3 * value + 3 * s * s * t * coordinates[i] +
          3 * s * t * t * coordinates[i + 2] + t ** 3 * coordinates[i + 4]));
      }
    }
    if (command === 'A') {
      const { center, radius, start, sweep, end } = circularArc(origin, coordinates);
      for (let step = 1; step < 32; step++) {
        const theta = start + sweep * step / 32;
        visit([center[0] + Math.cos(theta) * radius, center[1] + Math.sin(theta) * radius]);
      }
      visit(end);
    }
  }
  return winding !== 0;
}
const live = numbers(inkPath(curve, 8));
const stored = numbers(inkPath(curve.map(({ x, y, ...rest }) => ({ x: x - 30, y: y - 20, ...rest })), 8));
assert.equal(live.length, stored.length);
for (let index = 0; index < live.length; index++) {
  assert.ok(Math.abs(live[index] - stored[index] - (index % 2 ? 20 : 30)) < 0.000001, 'the saved stroke must match the live stroke after repositioning');
}

const corner = [point(16, 24), point(24, 24), point(24, 32), { ...point(22, 31), pressure: 0.85 }];
assert.match(roundInkPath(corner.slice(0, 1), 4), /^M 14(?:\.0+)? 24(?:\.0+)? A 2(?:\.0+)? 2(?:\.0+)? /, 'a pen tap should be a circle centered on the input');
const slowArc = Array.from({ length: 100 }, (_, index) => {
  const angle = index / 110;
  return point(30 * Math.sin(angle), 30 * (1 - Math.cos(angle)));
});
const outline = roundInkPath(slowArc, 4, 4);
assert.equal((outline.match(/M /g) ?? []).length, 1, 'a slow continuous curve must have a single outline');
assert.equal((outline.match(/ A /g) ?? []).length, 2, 'a slow continuous stroke needs caps at the ends only');
for (const zoom of [0.5, 1, 4]) {
  const quantized = slowArc.map((sample) => ({
    ...sample,
    x: Math.round(sample.x * zoom) / zoom,
    y: Math.round(sample.y * zoom) / zoom,
  }));
  const path = roundInkPath(quantized, 4, zoom);
  assert.ok(quantized.every((sample) => inkContains(path, sample.x, sample.y)), 'repeated and pixel-snapped samples must leave no gaps in the stroke');
}

for (const radius of [1, 1.6, 3]) {
  const loop = Array.from({ length: 101 }, (_, index) => {
    const angle = index * Math.PI / 50;
    return { ...point(8 + radius * Math.cos(angle), 8 + radius * Math.sin(angle)), timestamp: index * 12 };
  });
  const path = roundInkPath(loop, 4, 4);
  assert.equal(inkContains(path, 8, 8), radius < 2, `loop at radius ${radius} should respect the pen's footprint`);
  assert.ok(inkContains(path, 8 + radius, 8), 'a tight loop must still cover the input points');
}

const tinyTurns = Array.from({ length: 42 }, (_, index) => {
  const x = Math.round(index * 0.27) / 5;
  const y = Math.round(12 * Math.sin(2 * Math.PI * x / 3.6)) / 5;
  return { ...point(x, y), timestamp: index * 8 };
});
const tinyOutline = roundInkPath(tinyTurns, 4, 4);
assert.ok(inkContains(tinyOutline, 0.8, 3.9), 'a tight pixel-snapped turn should fill inside the swept pen tip');
const pressureTurns = tinyTurns.map((sample, index) => ({ ...sample, pressure: index % 6 < 3 ? 0.3 : 0.7 }));
const pressureOutline = roundInkPath(pressureTurns, 4, 4);
assert.ok(inkContains(pressureOutline, 0.8, 3.7), 'the tight turn should remain filled as the pressure changes');
assert.ok(pressureTurns.every((sample) => inkContains(pressureOutline, sample.x, sample.y)), 'pressure changes must leave no gaps along the trace');

const leadingEdge = (path) => path.split(' A ')[0];
function penTip(path) {
  const active = path.split('M ').at(-1);
  const edge = leadingEdge(active);
  const arc = numbers(active.slice(edge.length).split(/ [LCA]/)[1]);
  const from = numbers(edge).slice(-2);
  // Ordinary ribbon caps are semicircles. Swept joins may have unequal end radii.
  if (edge.includes(' L ')) return circularArc(from, arc).center;
  const [rightX, rightY] = arc.slice(-2);
  return [(from[0] + rightX) / 2, (from[1] + rightY) / 2];
}
for (let count = 2; count < corner.length; count++) {
  const prefix = roundInkPath(corner.slice(0, count), 4);
  assert.ok(roundInkPath(corner.slice(0, count + 1), 4).startsWith(leadingEdge(prefix)), 'turning the pen or varying pressure must not redraw the completed edge');
}

const sparse = [point(0, 0), point(10, 0), point(25, 10), point(32, 25)];
const straightPrefix = roundInkPath(sparse.slice(0, 2), 4);
const bent = roundInkPath(sparse, 4);
assert.ok(bent.startsWith(leadingEdge(straightPrefix)), 'smoothing a new bend must not redraw the existing line');
const curveEdges = [...leadingEdge(bent).matchAll(/ C (\S+) (\S+) (\S+) (\S+) (\S+) (\S+)/g)]
  .map((match) => match.slice(1).map(Number));
assert.equal(curveEdges.length, 3, 'a sparse arc should pass through all samples with curves on the same edge');
const [, firstEdge, nextEdge] = curveEdges;
const acrossJoin = [firstEdge[4] - firstEdge[2], firstEdge[5] - firstEdge[3]];
const afterJoin = [nextEdge[0] - firstEdge[4], nextEdge[1] - firstEdge[5]];
const cross = acrossJoin[0] * afterJoin[1] - acrossJoin[1] * afterJoin[0];
const dot = acrossJoin[0] * afterJoin[0] + acrossJoin[1] * afterJoin[1];
assert.ok(dot > 0 && Math.abs(cross / dot) < 0.001, 'consecutive curve edges should continue in the same direction through the join');

for (const zoom of [0.5, 1]) {
  const brush = new RoundInkPath(4, zoom);
  const track = [];
  let previous = '';
  let wobble = 0;
  for (let index = 0; index < 26; index++) {
    const sample = point(4 * index / zoom, (index % 2 ? 0.8 : -0.8) / zoom);
    track.push(sample, sample, sample);
    const next = brush.update(track);
    if (index >= 2) {
      const edge = leadingEdge(previous);
      const tail = edge.lastIndexOf(' C ');
      if (tail > edge.indexOf(' C ')) {
        assert.ok(next.startsWith(edge.slice(0, tail)), 'only the newest curve may change as new samples arrive');
      }
    }
    if (index >= 3) {
      const [x, y] = penTip(next);
      assert.ok(Math.abs(x - sample.x) * zoom < 0.3, 'smoothing must not make the tip trail a moving pen');
      if (index >= 5) wobble = Math.max(wobble, Math.abs(y) * zoom);
    }
    previous = next;
  }
  assert.ok(wobble < 0.38, `normal zoom should suppress sideways wobble, got ${wobble}px at ${zoom * 100}%`);
  assert.equal(previous, roundInkPath(track, 4, zoom), 'saved strokes must use the same smoothing as their live preview');
}

for (const zoom of [0.5, 1.75, 4]) {
  for (const speed of [0.95, 7]) {
    const brush = new RoundInkPath(4, zoom);
    const samples = [];
    const stair = [-1, -1, 1, 1, 0.6, -0.6];
    const intervals = [16, 16, 3, 29, 16, 16, 16, 16, 3, 16, 16, 45, 17, 16, 190];
    let distance = 0;
    let elapsed = 0;
    let error = 0;
    let count = 0;
    for (let index = 0; index < 72; index++) {
      distance += speed * (index % 3 === 0 ? 0.8 : 1.1);
      elapsed += intervals[index % intervals.length];
      const sideways = stair[index % stair.length];
      samples.push({
        ...point((0.8 * distance - 0.6 * sideways) / zoom, (0.6 * distance + 0.8 * sideways) / zoom),
        timestamp: elapsed,
      });
      const path = brush.update(samples);
      if (index < 8) continue;
      const [x, y] = penTip(path);
      error += ((-0.6 * x + 0.8 * y) * zoom) ** 2;
      count++;
      assert.ok(Math.abs((0.8 * x + 0.6 * y) * zoom - distance) < 1.6, 'the brush must keep up with the pen');
    }
    const rms = Math.sqrt(error / count);
    assert.ok(rms < 0.38, `uneven input causes ${rms.toFixed(2)}px of diagonal wobble at speed ${speed} and zoom ${zoom}`);
    const path = brush.update(samples);
    const steps = Math.floor(distance / speed);
    assert.ok(Array.from({ length: steps - 8 }, (_, index) => (index + 4) * speed / zoom)
      .every((travel) => [-0.6 / zoom, 0, 0.6 / zoom].some((offset) =>
        inkContains(path, 0.8 * travel - 0.6 * offset, 0.6 * travel + 0.8 * offset))), 'small zigzags must leave no gaps in the diagonal stroke');
  }
}

for (const rate of [30, 60, 120, 240]) {
  for (const speed of [65, 300]) {
    const zoom = 1.75;
    const brush = new RoundInkPath(4, zoom);
    const samples = [];
    let elapsed = 0, error = 0, count = 0;
    for (let index = 0; elapsed < 1.6; index++) {
      elapsed += (index % 3 === 0 ? 0.8 : 1.1) / rate;
      const travel = speed * elapsed;
      const noise = 0.85 * Math.sin(2 * Math.PI * 13 * elapsed) + 0.35 * Math.cos(2 * Math.PI * 21 * elapsed);
      samples.push({ ...point((0.8 * travel - 0.6 * noise) / zoom, (0.6 * travel + 0.8 * noise) / zoom), timestamp: 1000 * elapsed });
      const path = brush.update(samples);
      if (elapsed < 0.25) continue;
      const [x, y] = penTip(path);
      error += ((-0.6 * x + 0.8 * y) * zoom) ** 2;
      count++;
      assert.ok(Math.abs((0.8 * x + 0.6 * y) * zoom - travel) < 1.8, 'high-rate input must not make the tip lag');
    }
    assert.ok(Math.sqrt(error / count) < 0.4, `same movement should remain steady at ${rate} Hz and ${speed} px/s`);
  }
}

const rightAngle = Array.from({ length: 18 }, (_, index) => ({ ...point(4 * index, 20), timestamp: 15 * index }));
rightAngle.push({ ...point(68, 24), timestamp: 270 });
const [cornerX, cornerY] = penTip(roundInkPath(rightAngle, 4, 1.75));
assert.ok(Math.abs(cornerX - 68) * 1.75 < 0.6, 'a deliberate corner should not pull the tip sideways toward the previous direction');
assert.ok(Math.abs(cornerY - 24) * 1.75 < 0.7, 'a deliberate corner should stay close to the pen');

const ellipse = new RoundInkPath(4, 4);
const ellipsePoints = [];
let ellipseTime = 0;
for (let index = 0; index <= 96; index++) {
  const angle = index * Math.PI / 48;
  ellipseTime += index % 10 === 9 ? 120 : 16;
  const sample = { ...point(25 * (1 - Math.cos(angle)), 12.5 * Math.sin(angle)), timestamp: ellipseTime };
  ellipsePoints.push(sample);
  const path = ellipse.update(ellipsePoints);
  if (index < 2) continue;
  const [x, y] = penTip(path);
  assert.ok(Math.hypot(x - sample.x, y - sample.y) * 4 < 0.6, 'a tight clean curve should stay under the pen at high zoom');
}

for (const speed of [0.025, 0.09]) {
  const zoom = 1.75;
  const brush = new RoundInkPath(4, zoom);
  const samples = [];
  const stair = [-1, -1, 1, 1, 0.6, -0.6];
  let angle = 0, elapsed = 0, error = 0, count = 0;
  for (let index = 0; angle < 2 * Math.PI; index++) {
    angle += speed * (index % 3 === 0 ? 0.8 : 1.1);
    elapsed += index % 15 === 14 ? 150 : index % 9 === 8 ? 4 : 16;
    const expectedX = 84 * (1 - Math.cos(angle));
    const expectedY = 44 * Math.sin(angle);
    const normalX = -44 * Math.cos(angle), normalY = 84 * Math.sin(angle);
    const magnitude = Math.hypot(normalX, normalY);
    const noise = stair[index % stair.length];
    samples.push({
      ...point((expectedX + noise * normalX / magnitude) / zoom, (expectedY + noise * normalY / magnitude) / zoom),
      timestamp: elapsed,
    });
    const path = brush.update(samples);
    if (index < 8) continue;
    const [x, y] = penTip(path);
    error += (((x * zoom - expectedX) * normalX + (y * zoom - expectedY) * normalY) / magnitude) ** 2;
    count++;
  }
  const rms = Math.sqrt(error / count);
  assert.ok(rms < (speed < 0.05 ? 0.4 : 0.92), `a noisy turn should track the intended curve, got ${rms.toFixed(2)}px error`);
  assert.equal(brush.update(samples), roundInkPath(samples, 4, zoom), 'a noisy curve should keep the same shape after pen-up');
}

const widthChanges = Array.from({ length: 9 }, (_, index) => ({ ...point(index * 6, 0), timestamp: index * 16 }));
const beforePause = roundInkPath(widthChanges, 4, 4);
widthChanges.push({ ...point(54, 0), pressure: 0.75, timestamp: 400 });
const afterPause = roundInkPath(widthChanges, 4, 4);
const tipRadius = (path) => Number(path.split(' A ')[1].split(' ')[0]);
assert.ok((tipRadius(afterPause) - tipRadius(beforePause)) * 4 < 1, 'a delayed sample must not produce a sudden width jump');

for (const zoom of [0.5, 1.75, 4]) {
  let angle = 0;
  const quantized = Array.from({ length: 112 }, (_, index) => {
    angle += [0.057, 0.021, 0.049, 0.041, 0.043][index % 5];
    const snap = (value) => Math.round(value / 0.8) * 0.8 / zoom;
    return { ...point(snap(58 * (1 - Math.cos(angle))), snap(34 * Math.sin(angle))), timestamp: index * 8 };
  });
  const path = roundInkPath(quantized, 4, zoom);
  const midpoint = ([x, y], [rx, ry]) => [(x + rx) / 2, (y + ry) / 2];
  const ends = (rail) => rail.split(' C ').map((segment) => numbers(segment).slice(-2));
  const samples = path.split('M ').slice(1).flatMap((contour) => {
    const [leftRail, rightRail] = contour.split(' A ');
    if (leftRail.includes(' L ')) {
      return [midpoint(numbers(leftRail).slice(0, 2), numbers(rightRail).slice(-2)), penTip(contour)];
    }
    const left = ends(leftRail), right = ends(rightRail).reverse();
    return left.map((point, index) => midpoint(point, right[index]));
  });
  const centers = samples.filter(([x, y], index) => !index || Math.hypot(x - samples[index - 1][0], y - samples[index - 1][1]) > 0.002);
  const heading = centers.slice(1).map(([x, y], index) => Math.atan2(y - centers[index][1], x - centers[index][0]));
  const wrap = (value) => Math.atan2(Math.sin(value), Math.cos(value));
  const turn = heading.slice(1).map((value, index) => wrap(value - heading[index]));
  const turnChanges = turn.slice(1).map((value, index) => wrap(value - turn[index])).slice(3, -2);
  const rms = Math.sqrt(turnChanges.reduce((sum, value) => sum + value ** 2, 0) / turnChanges.length);
  assert.ok(rms < 0.18, `settled ink should remove visible steps from a quantized curve at ${zoom * 100}% zoom`);
}

console.log('Ink tip and outline geometry passed');
