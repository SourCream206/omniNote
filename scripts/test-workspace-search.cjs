const assert = require('node:assert/strict');
const { inkStrokesForPage, searchWorkspace } = require('../.tools/test-build/workspaceSearch.js');

const nodes = [
  { id:'book-a', parent_id:null, kind:'notebook', title:'Physics' },
  { id:'folder-a', parent_id:'book-a', kind:'folder', title:'Week one' },
  { id:'page-a', parent_id:'folder-a', kind:'page', title:'Lecture notes' },
  { id:'page-b', parent_id:'book-a', kind:'page', title:'Slides' },
  { id:'book-b', parent_id:null, kind:'notebook', title:'Private' },
  { id:'page-c', parent_id:'book-b', kind:'page', title:'Resistor plan' },
];
const snapshot = { nodes, objects:[
  { id:'text-a', page_id:'page-a', type:'text', payload:{ doc:{ type:'doc', content:[{ type:'paragraph', content:[{ type:'text', text:'A resistor limits current.' }] }] } } },
  { id:'file-b', page_id:'page-b', type:'document', payload:{ name:'resistor-slides.pdf' } },
], documentPages:[], assets:[] };

assert.deepEqual(searchWorkspace(snapshot, 'tab', 'page-a', 'resistor').map((hit) => hit.objectId), ['text-a']);
assert.deepEqual(searchWorkspace(snapshot, 'notebook', 'page-a', 'resistor').map((hit) => hit.pageId), ['page-a', 'page-b']);
assert.deepEqual(searchWorkspace(snapshot, 'open', 'page-a', 'resistor').map((hit) => hit.pageId), ['page-c']);
assert.equal(searchWorkspace(snapshot, 'tab', 'page-a', '').length, 0);
assert.ok(searchWorkspace(snapshot, 'open', 'page-a', '').length >= 3);

const inkBounds = { x: -20, y: 30, width: 100, height: 20 };
const inkLines = [{ text: 'Resistor values', bounds: inkBounds }];
const inkSearch = searchWorkspace(snapshot, 'tab', 'page-a', 'RESISTOR', inkLines);
assert.deepEqual(inkSearch.map((hit) => hit.kind), ['note', 'ink']);
assert.deepEqual(inkSearch[1], {
  pageId: 'page-a', title: 'Lecture notes', excerpt: 'Resistor values', kind: 'ink', inkBounds,
});
assert.deepEqual(searchWorkspace(snapshot, 'tab', 'page-a', 'resistor values', inkLines).map((hit) => hit.kind), ['ink']);
assert.deepEqual(searchWorkspace(snapshot, 'notebook', 'page-a', 'resistor', inkLines).map((hit) => hit.kind), ['note', 'file']);

const stroke = { type: 'ink', page_id: 'page-a', x: -20, y: 30, payload: { points: [{ x: 2, y: 5 }, { x: 10, y: 16 }, { x: NaN, y: 8 }] } };
assert.deepEqual(inkStrokesForPage([
  stroke,
  { ...stroke, page_id: 'page-b' },
  { ...stroke, payload: { ...stroke.payload, highlighter: true } },
  ...snapshot.objects,
], 'page-a'), [[[-18, 35], [-10, 46]]]);
