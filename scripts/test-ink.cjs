const assert = require('node:assert/strict');
const getStroke = require('perfect-freehand').default;
const { inkPath } = require('../.tools/test-build/ink.js');

const point = (x, y) => ({ x, y, pressure: 0.5, tiltX: 0, tiltY: 0, timestamp: 0 });
const points = [point(0, 0), point(100, 0)];
const path = inkPath(points, 8);
const coordinates = [...path.matchAll(/(?:M|Q)\s+(-?[\d.]+)\s+(-?[\d.]+)/g)].map((match) => Number(match[1]));

assert.ok(Math.max(...coordinates) >= 99, 'the ink tip must reach the latest pointer position');

const outline = getStroke(points.map(({ x, y, pressure }) => [x, y, pressure]), {
  size: 8, thinning: 0.65, smoothing: 0.5, streamline: 0,
  simulatePressure: false, last: true, start: { cap: true }, end: { cap: true },
});
assert.equal((path.match(/Q /g) ?? []).length, outline.length, 'the closed path must include every outline point');

const curve = [point(50, 40), point(75, 45), point(90, 80), point(120, 70)];
const numbers = (value) => [...value.matchAll(/-?\d+(?:\.\d+)?(?:e[-+]?\d+)?/gi)].map((match) => Number(match[0]));
const live = numbers(inkPath(curve, 8));
const stored = numbers(inkPath(curve.map(({ x, y, ...rest }) => ({ x: x - 30, y: y - 20, ...rest })), 8));
assert.equal(live.length, stored.length);
for (let index = 0; index < live.length; index++) {
  assert.ok(Math.abs(live[index] - stored[index] - (index % 2 ? 20 : 30)) < 0.000001, 'the saved stroke must match the live stroke after repositioning');
}

console.log('Ink tip and outline geometry passed');
