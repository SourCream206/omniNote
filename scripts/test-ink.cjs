const assert = require('node:assert/strict');
const { inkPath, roundInkPath } = require('../.tools/test-build/ink.js');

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

const sparse = [point(0, 0), point(10, 0), point(25, 10)];
const straightPrefix = roundInkPath(sparse.slice(0, 2), 4);
const bent = roundInkPath(sparse, 4);
assert.ok(bent.startsWith(straightPrefix), 'smoothing a new bend must not redraw the existing line');
const addedCenters = [...bent.slice(straightPrefix.length).matchAll(/M (\S+) (\S+) A (\S+)/g)]
  .map(([, left, y, radius]) => ({ x: Number(left) + Number(radius), y: Number(y) }));
assert.ok(addedCenters.some(({ x, y }) => x > 12 && x < 22 && y < (x - 10) * (10 / 15) - 0.4), 'a sparse curve must follow the incoming direction into the bend');

console.log('Ink tip and outline geometry passed');
