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
for (let count = 1; count < corner.length; count++) {
  const prefix = roundInkPath(corner.slice(0, count), 4);
  assert.ok(roundInkPath(corner.slice(0, count + 1), 4).startsWith(prefix), 'turning the pen or varying pressure must only add ink');
}

const sparse = [point(0, 0), point(10, 0), point(25, 10), point(32, 25)];
const straightPrefix = roundInkPath(sparse.slice(0, 2), 4);
const bent = roundInkPath(sparse, 4);
assert.ok(bent.startsWith(straightPrefix), 'smoothing a new bend must not redraw the existing line');
const curveEdges = [...bent.matchAll(/M (\S+) (\S+) C (\S+) (\S+) (\S+) (\S+) (\S+) (\S+)/g)]
  .map((match) => match.slice(1).map(Number));
assert.equal(curveEdges.length, 2, 'a sparse arc needs two curved joins through its sample points');
const [firstEdge, nextEdge] = curveEdges;
assert.deepEqual(firstEdge.slice(6), nextEdge.slice(0, 2), 'consecutive curves should meet at a common edge point');
const acrossJoin = [firstEdge[6] - firstEdge[4], firstEdge[7] - firstEdge[5]];
const afterJoin = [nextEdge[2] - nextEdge[0], nextEdge[3] - nextEdge[1]];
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
    track.push(sample);
    const next = brush.update(track);
    assert.ok(next.startsWith(previous), 'normal zoom smoothing must not change ink behind the tip');
    const [, left, y, radius] = [...next.slice(previous.length).matchAll(/M (\S+) (\S+) A (\S+)/g)].at(-1);
    if (index >= 3) assert.ok(Math.abs(Number(left) + Number(radius) - sample.x) * zoom < 0.3, 'smoothing must not make the tip trail a moving pen');
    if (index >= 5) wobble = Math.max(wobble, Math.abs(Number(y)) * zoom);
    previous = next;
  }
  assert.ok(wobble < 0.38, `normal zoom should suppress sideways wobble, got ${wobble}px at ${zoom * 100}%`);
  assert.equal(previous, roundInkPath(track, 4, zoom), 'saved strokes must use the same smoothing as their live preview');
}
assert.equal(roundInkPath(sparse, 4, 4), roundInkPath(sparse, 4), 'the accepted high zoom brush should stay unchanged');

console.log('Ink tip and outline geometry passed');
