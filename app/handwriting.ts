import type { CanvasObject, InkPayload, InkSearchLine } from './types';
import { inkStrokesForPage } from './workspaceSearch';

export function isWriting(object: CanvasObject) {
  if (object.type !== 'ink') return false;
  const { points, highlighter } = object.payload as InkPayload;
  return !highlighter && Array.isArray(points) && points.length > 0;
}

// The native command accepts at most 250,000 points. Keep IPC and recognition
// latency bounded, preferring whitespace between lines for each split.
const targetPoints = 32_000;
const maxPoints = 240_000;
function* batches(writing: readonly CanvasObject[]) {
  let batch: CanvasObject[] = [];
  let size = 0, bottom = -Infinity;
  const order = new Map(writing.map((o, index) => [o, index]));
  const chronological = (a: CanvasObject, b: CanvasObject) => order.get(a)! - order.get(b)!;
  for (const object of [...writing].sort((a, b) => a.y - b.y)) {
    const payload = object.payload as InkPayload;
    const count = payload.points.length;
    if (size && (size + count > maxPoints || object.y + payload.width * 2 >= bottom && (size >= targetPoints || object.y - bottom > 120))) {
      yield batch.sort(chronological);
      batch = [];
      size = 0;
      bottom = -Infinity;
    }
    if (count > maxPoints) {
      for (let i = 0; i < count; i += maxPoints) {
        yield [{ ...object, payload: { ...payload, points: payload.points.slice(i, i + maxPoints) } }];
      }
      continue;
    }
    batch.push(object);
    size += count;
    // Each saved pen stroke includes two nib widths of empty padding per side.
    bottom = Math.max(bottom, object.y + object.height - payload.width * 2);
  }
  if (batch.length) yield batch.sort(chronological);
}

// Canvas edits replace objects. Identity keys invalidate moved/erased ink
// without hashing the point streams or retaining old pages after close.
const identities = new WeakMap<CanvasObject, number>();
let nextId = 0;
type RecognizedLine = InkSearchLine & { strokeIds: string[] };
const cache = new Map<string, Promise<RecognizedLine[]>>();

function readBatch(batch: CanvasObject[]) {
  const key = batch.map(object => {
    if (!identities.has(object)) identities.set(object, ++nextId);
    return identities.get(object);
  }).join(',');
  let pending = cache.get(key);
  if (pending) cache.delete(key);
  else {
    const ids: string[] = [];
    const strokes = inkStrokesForPage(batch, batch[0].page_id, ids);
    pending = strokes.length ? window.whiteboard.recognizeInk(strokes).then(lines => lines.map(({ text, bounds, strokeIndices }) => ({
      text, bounds, strokeIds: (strokeIndices ?? []).map(index => ids[index]).filter(Boolean),
    }))) : Promise.resolve([]);
    pending.catch(() => { if (cache.get(key) === pending) cache.delete(key); });
  }
  cache.set(key, pending);
  if (cache.size > 64) cache.delete(cache.keys().next().value!);
  return pending;
}

export async function readHandwriting(writing: readonly CanvasObject[], signal: AbortSignal, progress?: (lines: InkSearchLine[]) => void) {
  const lines: RecognizedLine[] = [];
  for (const batch of batches(writing)) {
    signal.throwIfAborted();
    const recognized = await readBatch(batch);
    signal.throwIfAborted();
    for (const line of recognized) lines.push(line);
    progress?.(lines.slice());
  }
  return lines;
}
// Replace only strokes identified by the recognizer. Unrecognized marks,
// highlighter and anything edited while analysis ran remain on the page.
export function replaceWriting(current: CanvasObject[], writing: CanvasObject[], lines: RecognizedLine[], measure: (text: string, size: number) => number) {
  const original = new Map(writing.map(o => [o.id, o]));
  const live = new Set(current);
  const remove = new Set<CanvasObject>();
  const notes: CanvasObject[] = [];
  for (const { text, bounds, strokeIds } of lines) {
    const strokes = strokeIds.map(id => original.get(id));
    if (!text.trim() || !strokes.length || strokes.some(o => !o || !live.has(o) || remove.has(o))) continue;
    const first = strokes[0]!;
    const size = Math.max(14, Math.min(48, Math.round(bounds.height * 0.8)));
    const color = (first.payload as InkPayload).color;
    const width = Math.max(40, Math.ceil(measure(text, size)) + 12);
    notes.push({
      id: crypto.randomUUID(), page_id: first.page_id, type: 'text',
      x: bounds.x, y: bounds.y, width, height: Math.ceil(size * 1.5) + 4,
      z_index: first.z_index, group_id: null, payload_version: 1,
      payload: { doc: { type: 'doc', content: [{ type: 'paragraph', content: [{
        type: 'text', text, marks: [{ type: 'textStyle', attrs: { fontSize: size + 'px', color } }],
      }] }] } },
    });
    for (const stroke of strokes) remove.add(stroke!);
  }
  return notes.length ? [...current.filter(o => !remove.has(o)), ...notes] : current;
}
