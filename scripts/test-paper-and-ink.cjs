const assert = require('node:assert/strict');
const { pageLayout, occupiedSheets, printWidth, printHeight } = require('../.tools/test-build/pageLayout.js');
const { isWriting, readHandwriting, replaceWriting } = require('../.tools/test-build/handwriting.js');
const { eraseInk } = require('../.tools/test-build/ink.js');
const { buildSearchIndex } = require('../.tools/test-build/workspaceSearch.js');

const dot = { x: -200, y: -195, width: 4, height: 4 };
const wide = { x: -200, y: -195, width: printWidth * 2, height: printHeight * 4 };
const layout = pageLayout([dot, wide], false);
assert.equal(layout.scale, 0.5);
assert.equal(layout.count, 2);
assert.deepEqual(occupiedSheets([dot, wide], layout), [[layout.y, [dot, wide]], [layout.y + layout.height, [wide]]]);
const blank = pageLayout([], true);
assert.equal(blank.scale, 1);
assert.equal(blank.count, 1);
assert.equal(occupiedSheets([], blank).length, 1);
const bottom = { ...dot, x: 0, y: printHeight * 999 };
assert.equal(occupiedSheets([bottom], blank).length, 1);
assert.equal(pageLayout([bottom], true).count, 1000);
assert.equal(pageLayout([bottom], false).count, 1);
const adjacent = { ...bottom, y: printHeight };
assert.deepEqual(occupiedSheets([adjacent], blank), [[printHeight, [adjacent]]]);

const slide = { x:0, y:0, width:600, height:850 };
const slide2 = { ...slide, y:860 };
const mark = { ...dot, y:910, x:15 };
const handout = [slide, slide2, mark];
assert.deepEqual(occupiedSheets(handout, pageLayout(handout, false)), [[0, [slide]], [860, [slide2, mark]]]);
assert.deepEqual(occupiedSheets(handout, pageLayout(handout, true)), [[0, handout], [printHeight, [slide2]]]);

const stroke = { ...dot, id:'i', type:'ink', page_id:'a', payload:{ width:2, points:[{x:1,y:2},{x:3,y:2}] } };
const objects = [stroke, {...stroke, x:100}];
assert.equal(eraseInk(objects, 90, 90, 6, false), objects);
assert.deepEqual(eraseInk(objects, -199, -193, 1, false), objects.slice(1));
assert.ok(isWriting(stroke));
assert.ok(!isWriting({...stroke, payload:{...stroke.payload, highlighter:true}}));

const search = buildSearchIndex({ nodes:[{id:'a',kind:'page',title:'A'}], objects:[
  { id:'t',type:'text',page_id:'a',payload:{doc:{type:'paragraph',content:[{text:'elec'},{text:'tron'}]}} },
], assets:[],documentPages:[] },'tab','a',[{text:'A   whole line', bounds:dot}]);
assert.equal(search('Electron')[0].objectId, 't');
assert.equal(search('whole line')[0].inkBounds, dot);

async function testHandwriting() {
  const controller = new AbortController();
  const calls = [];
  global.window = { whiteboard: { recognizeInk: async strokes => {
    const size = strokes.reduce((n, points) => n + points.length, 0);
    assert.ok(size <= 250000);
    calls.push(size);
    return [{text:'Hello',bounds:dot,strokeIndices:[0]}];
  } } };
  const large = Array.from({length: 9}, (_,i) => ({ ...stroke, y:i*50, payload:{width:2,points:Array(32000).fill({x:2,y:3})} }));
  const lines = await readHandwriting(large, controller.signal);
  assert.equal(calls.reduce((a,b)=>a+b), 288000);
  const initial = calls.length;
  assert.deepEqual(await readHandwriting(large, controller.signal), lines);
  assert.equal(calls.length, initial);
  large[1] = {...large[1], x:24};
  await readHandwriting(large, controller.signal);
  assert.equal(calls.length, initial + 1);
  const match = await readHandwriting([stroke], controller.signal);
  const untouched = { ...stroke, id: 'other' };
  const updated = replaceWriting([stroke, untouched], [stroke, untouched], match, () => 100);
  assert.equal(updated.length, 2);
  assert.equal(updated[0], untouched);
  assert.equal(updated[1].type, 'text');
  assert.equal(updated[1].x, dot.x);
  assert.equal(updated[1].payload.doc.content[0].content[0].text, 'Hello');
  const moved = [{...stroke, x:11}];
  assert.equal(replaceWriting(moved, [stroke], match, () => 100), moved);
  assert.equal(replaceWriting(objects, [stroke], [], () => 100), objects);
  controller.abort();
  await assert.rejects(readHandwriting(large, controller.signal), {name:'AbortError'});
  console.log('A4 layout, sparse sheets, erasing, indexed search and batched recognition passed');
}
testHandwriting().catch(error => {console.error(error); process.exitCode=1;});