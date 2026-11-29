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
const live = numbers(inkPath(curve, 8));
const stored = numbers(inkPath(curve.map(({ x, y, ...rest }) => ({ x: x - 30, y: y - 20, ...rest })), 8));
assert.equal(live.length, stored.length);
for (let index = 0; index < live.length; index++) {
  assert.ok(Math.abs(live[index] - stored[index] - (index % 2 ? 20 : 30)) < 0.000001, 'the saved stroke must match the live stroke after repositioning');
}

const corner = [point(16, 24), point(24, 24), point(24, 32), { ...point(22, 31), pressure: 0.85 }];
assert.match(roundInkPath(corner.slice(0, 1), 4), /^M 14(?:\.000)? 24(?:\.000)? A 2(?:\.000)? 2(?:\.000)? /, 'a pen tap should be a circle centered on the input');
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
  assert.equal((path.match(/M /g) ?? []).length, 1, 'repeated and pixel-snapped pen samples must not split a slow stroke');
  assert.equal((path.match(/ A /g) ?? []).length, 2);
}

const leadingEdge = (path) => path.split(' A ')[0];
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
    if (index >= 2) assert.ok(next.startsWith(leadingEdge(previous)), 'normal zoom smoothing must not change the completed edge');
    if (index >= 3) {
      const edge = leadingEdge(next);
      const [leftX, leftY] = numbers(edge).slice(-2);
      const [, rightX, rightY] = next.slice(edge.length).match(/^ A \S+ \S+ 0 0 1 (\S+) (\S+)/);
      const x = (leftX + Number(rightX)) / 2;
      const y = (leftY + Number(rightY)) / 2;
      assert.ok(Math.abs(x - sample.x) * zoom < 0.3, 'smoothing must not make the tip trail a moving pen');
      if (index >= 5) wobble = Math.max(wobble, Math.abs(y) * zoom);
    }
    previous = next;
  }
  assert.ok(wobble < 0.38, `normal zoom should suppress sideways wobble, got ${wobble}px at ${zoom * 100}%`);
  assert.equal(previous, roundInkPath(track, 4, zoom), 'saved strokes must use the same smoothing as their live preview');
}
assert.equal(roundInkPath(sparse, 4, 4), roundInkPath(sparse, 4), 'the accepted high zoom brush should stay unchanged');

console.log('Ink tip and outline geometry passed');
