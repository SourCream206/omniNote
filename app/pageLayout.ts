import type { CanvasBounds } from './types';

// A4 portrait, 10 mm margins. CSS uses 96 px per inch.
export const printWidth = 190 * 96 / 25.4;
export const printHeight = 277 * 96 / 25.4;

export function pageLayout(objects: readonly CanvasBounds[], paged: boolean) {
  let x = paged || !objects.length ? 0 : Infinity;
  let y = x;
  let right = paged ? printWidth : -Infinity;
  let bottom = paged ? printHeight : -Infinity;
  for (const object of objects) {
    x = Math.min(x, object.x);
    y = Math.min(y, object.y);
    right = Math.max(right, object.x + object.width);
    bottom = Math.max(bottom, object.y + object.height);
  }
  const width = Math.max(printWidth, right - x);
  const scale = printWidth / width;
  const height = printHeight / scale;
  return { x, y, width, height, scale, paged, count: Math.max(1, Math.ceil((bottom - y) / height - 1e-9)) };
}

// Index only occupied sheets. A mark far down an infinite canvas should
// not allocate or print thousands of blank sheets.
export function occupiedSheets<T extends CanvasBounds>(objects: readonly T[], layout: ReturnType<typeof pageLayout>) {
  const sheets = new Map<number, T[]>();
  // On freeform pages prefer a break in whitespace. Keep a slide and its
  // overlaid handwriting together whenever the whole band fits a sheet.
  // In A4 mode honor the displayed page breaks exactly.
  const origins = new Map<T, number>();
  if (!layout.paged) {
    const sorted = [...objects].sort((a, b) => a.y - b.y);
    let origin = layout.y;
    for (let i = 0; i < sorted.length;) {
      const top = sorted[i].y;
      let bottom = top + sorted[i].height;
      let end = i + 1;
      while (end < sorted.length && sorted[end].y < bottom) {
        bottom = Math.max(bottom, sorted[end].y + sorted[end].height);
        end++;
      }
      const sheet = Math.floor((top - origin) / layout.height);
      if (bottom - top <= layout.height && bottom > origin + (sheet + 1) * layout.height) origin = top;
      while (i < end) origins.set(sorted[i++], origin);
    }
  }
  for (const object of objects) {
    const origin = origins.get(object) ?? layout.y;
    const offset = object.y - origin;
    const first = Math.floor(offset / layout.height);
    const last = Math.max(first, Math.ceil((offset + object.height) / layout.height - 1e-9) - 1);
    if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || last - first > 10000) {
      throw new Error('An object spans too many A4 sheets. Resize it before printing.');
    }
    for (let index = first; index <= last; index++) {
      const top = origin + index * layout.height;
      let sheet = sheets.get(top);
      if (!sheet) { sheet = []; sheets.set(top, sheet); }
      sheet.push(object);
    }
  }
  if (!sheets.size) sheets.set(layout.y, []);
  return [...sheets].sort(([a], [b]) => a - b);
}
