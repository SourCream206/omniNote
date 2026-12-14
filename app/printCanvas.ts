import { generateHTML, type JSONContent } from '@tiptap/react';
import DOMPurify from 'dompurify';
import { strokePath } from './ink';
import { paperColor, textAppearance, textExtensions } from './noteStyle';
import { occupiedSheets, pageLayout } from './pageLayout';
import { readableInk } from './pageColor';
import type { CanvasBounds, CanvasObject, InkPayload, PaperStyle } from './types';

type PrintItem = CanvasBounds & { element: HTMLElement };
const px = (n: number) => n + 'px';

function renderNote(object: CanvasObject) {
  const note = document.createElement('div');
  const appearance = textAppearance(object);
  note.className = 'canvas-object object-text' + (appearance.color ? ' boxed-note' : '');
  note.style.backgroundColor = paperColor(appearance);
  const body = document.createElement('div');
  body.className = 'text-body';
  const rich = document.createElement('div');
  rich.className = 'rich-content';
  rich.innerHTML = DOMPurify.sanitize(generateHTML((object.payload as { doc: JSONContent }).doc, textExtensions));
  body.append(rich);
  note.append(body);
  return note;
}

function renderInk(ink: InkPayload) {
  const wrapper = document.createElement('div');
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'ink-svg');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', strokePath(ink));
  path.setAttribute('fill', readableInk(ink.color, '#ffffff', ink.highlighter));
  if (ink.highlighter) path.setAttribute('opacity', '0.35');
  svg.append(path);
  wrapper.append(svg);
  return wrapper;
}

// Flatten PDF printouts into individual images so a 300-page document is
// decoded once and each sheet only contains its own visible portion.
async function renderPdf(object: CanvasObject, bytes: Uint8Array, printout: boolean, image: (blob: Blob) => HTMLImageElement, signal: AbortSignal) {
  const { pdfjs } = await import('./DocumentPreview');
  const task = pdfjs.getDocument({ data: bytes });
  const result: PrintItem[] = [];
  const canvas = document.createElement('canvas');
  try {
    const pdf = await task.promise;
    const width = Math.max(200, object.width - (printout ? 24 : 32));
    let y = 8;
    for (let i = 1; i <= pdf.numPages && (printout || y < object.height); i++) {
      signal.throwIfAborted();
      const page = await pdf.getPage(i);
      const base = page.getViewport({ scale: 1 });
      const height = width * base.height / base.width;
      const scale = Math.min(2, 4096 / Math.max(width, height), Math.sqrt(4_000_000 / (width * height)));
      const viewport = page.getViewport({ scale: width * scale / base.width });
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      await page.render({ canvas, viewport }).promise;
      const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(
        data => data ? resolve(data) : reject(new Error('Could not print PDF page ' + i)), 'image/jpeg', 0.94));
      page.cleanup();
      const element = document.createElement('div');
      element.style.overflow = 'hidden';
      const img = image(blob);
      img.style.width = '100%';
      img.style.height = px(height);
      element.append(img);
      result.push({ element, x: object.x + (object.width - width) / 2, y: object.y + y, width,
        height: printout ? height : Math.min(height, object.height - y) });
      y += Math.ceil(height) + 8;
    }
    return result;
  } finally {
    canvas.width = canvas.height = 0;
    await task.destroy();
  }
}

async function renderItems(objects: readonly CanvasObject[], image: (blob: Blob) => HTMLImageElement, signal: AbortSignal) {
  const items: PrintItem[] = [];
  let yieldAt = performance.now() + 16;
  for (const object of [...objects].sort((a, b) => a.z_index - b.z_index)) {
    if (performance.now() > yieldAt) {
      await new Promise(resolve => setTimeout(resolve, 0));
      yieldAt = performance.now() + 16;
    }
    signal.throwIfAborted();
    const payload = object.payload;
    let element: HTMLElement;
    if (object.type === 'ink') element = renderInk(payload as InkPayload);
    else if (object.type === 'text') element = renderNote(object);
    else if ('assetId' in payload && object.type === 'image' && !payload.previewFailed) {
      element = image(new Blob([new Uint8Array(await window.whiteboard.readAsset(payload.assetId))]));
    } else if ('assetId' in payload && object.type === 'document' && !payload.fileTileCompact && !payload.previewFailed) {
      const bytes = await window.whiteboard.readAsset(payload.assetId);
      const printout = payload.presentation === 'printout';
      if (payload.format === 'pdf') {
        for (const part of await renderPdf(object, bytes, printout, image, signal)) items.push(part);
        continue;
      }
      const { documentHtml } = await import('./DocumentPreview');
      const frame = document.createElement('iframe');
      frame.setAttribute('sandbox', 'allow-same-origin');
      frame.style.border = 'none';
      frame.srcdoc = await documentHtml(bytes, payload.format, printout);
      element = frame;
    } else {
      element = document.createElement('div');
      element.textContent = 'name' in payload ? payload.name : 'objectType' in payload ? payload.objectType : object.type;
      element.className = 'print-file';
    }
    items.push({ x: object.x, y: object.y, width: object.width, height: object.height, element });
  }
  return items;
}

// Print from the model. The editor only mounts objects near the camera.
export async function printCanvas(objects: readonly CanvasObject[], style: PaperStyle, signal: AbortSignal) {
  const root = document.createElement('div');
  root.className = 'print-pages';
  root.dataset.paper = style;
  root.inert = true;
  const urls: string[] = [];
  const image = (blob: Blob) => {
    const img = document.createElement('img');
    img.src = URL.createObjectURL(blob);
    urls.push(img.src);
    return img;
  };
  try {
    const items = await renderItems(objects, image, signal);
    signal.throwIfAborted();
    const layout = pageLayout([...objects, ...items], style === 'a4');
    const frames: Promise<void>[] = [];
    for (const [top, parts] of occupiedSheets(items, layout)) {
      const sheet = document.createElement('section');
      const layer = document.createElement('div');
      layer.style.transform = 'scale(' + layout.scale + ')';
      for (const item of parts) {
        const node = item.element.parentNode ? item.element.cloneNode(true) as HTMLElement : item.element;
        Object.assign(node.style, { position: 'absolute', left: px(item.x - layout.x),
          top: px(item.y - top), width: px(item.width), height: px(item.height) });
        if (node instanceof HTMLIFrameElement) frames.push(new Promise(resolve => { node.onload = () => resolve(); }));
        layer.append(node);
      }
      sheet.append(layer);
      root.append(sheet);
    }
    document.body.append(root);
    await Promise.all([...frames, document.fonts.ready]);
    // Keep decoded bitmaps bounded even for textbook-sized printouts.
    const images = Array.from(root.querySelectorAll('img'));
    for (let i = 0; i < images.length; i += 4) {
      signal.throwIfAborted();
      await Promise.all(images.slice(i, i + 4).map(img => img.decode()));
    }
    signal.throwIfAborted();
    await window.whiteboard.exportPagePdf();
  } finally {
    root.remove();
    urls.forEach(url => URL.revokeObjectURL(url));
  }
}