import type { CanvasBounds, CanvasObject, InkPayload, InkSearchLine, InkSearchStroke, Snapshot, TreeNode } from './types';

export type SearchMode = 'open' | 'tab' | 'notebook';
export interface SearchHit { pageId: string; objectId?: string; inkBounds?: CanvasBounds; title: string; excerpt: string; kind: 'page' | 'note' | 'file' | 'ink' }
type SearchSnapshot = Pick<Snapshot, 'nodes' | 'objects' | 'assets' | 'documentPages'>;

function textOf(value: unknown): string {
  if (!value || typeof value !== 'object') return '';
  const node = value as { text?: unknown; type?: string; content?: unknown[] };
  if (node.type === 'hardBreak') return ' ';
  if (typeof node.text === 'string') return node.text;
  return Array.isArray(node.content) ? node.content.map(textOf).join(node.type === 'paragraph' || node.type === 'heading' ? '' : ' ') : '';
}

function notebookFor(nodes: Map<string, TreeNode>, pageId: string | null): string | null {
  let current = pageId ? nodes.get(pageId) : undefined;
  const seen = new Set<string>();
  while (current && !seen.has(current.id)) {
    if (current.kind === 'notebook') return current.id;
    seen.add(current.id);
    current = current.parent_id ? nodes.get(current.parent_id) : undefined;
  }
  return null;
}

function excerpt(clean: string, index: number): string {
  const start = Math.max(0, index - 36);
  return `${start ? '…' : ''}${clean.slice(start, start + 110)}${start + 110 < clean.length ? '…' : ''}`;
}

function objectText(object: CanvasObject): string {
  if (object.type === 'text') return textOf((object.payload as { doc?: unknown }).doc);
  if (['document', 'image', 'audio', 'video'].includes(object.type)) return String((object.payload as { name?: string }).name ?? '');
  return '';
}

export function inkStrokesForPage(objects: readonly CanvasObject[], pageId: string, ids?: string[]): InkSearchStroke[] {
  const strokes: InkSearchStroke[] = [];
  for (const object of objects) {
    if (object.type !== 'ink' || object.page_id !== pageId) continue;
    const { highlighter, points } = object.payload as InkPayload;
    if (highlighter || !Array.isArray(points)) continue;
    const stroke: InkSearchStroke = [];
    for (const point of points) {
      if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y)) continue;
      const x = object.x + point.x;
      const y = object.y + point.y;
      if (Number.isFinite(x) && Number.isFinite(y)) stroke.push([x, y]);
    }
    if (stroke.length) { strokes.push(stroke); ids?.push(object.id); }
  }
  return strokes;
}

// Build searchable text once per data revision, independent of camera and query changes.
export function buildSearchIndex(snapshot: SearchSnapshot, mode: SearchMode, activePageId: string | null, inkLines: readonly InkSearchLine[] = []) {
  const entries: { hit: SearchHit; normalized: string; content: string }[] = [];
  function add(hit: SearchHit, value: string) {
    const content = value.replace(/\s+/g, ' ').trim();
    if (content || mode === 'open') entries.push({ hit, normalized: content.toLocaleLowerCase(), content });
  }
  const nodes = new Map(snapshot.nodes.map((node) => [node.id, node]));
  const notebookId = notebookFor(nodes, activePageId) ?? snapshot.nodes.find((node) => node.kind === 'notebook')?.id ?? null;
  const objectsByPage = new Map<string, CanvasObject[]>();
  if (mode !== 'open') for (const object of snapshot.objects) {
    if (mode === 'tab' && object.page_id !== activePageId || object.type === 'ink' || object.type === 'extension') continue;
    const objects = objectsByPage.get(object.page_id) ?? [];
    objects.push(object);
    objectsByPage.set(object.page_id, objects);
  }
  const assetNames = new Map(snapshot.assets.map((asset) => [asset.id, asset.original_name]));
  const documentNames = new Map(snapshot.documentPages.map((item) => [item.page_id, assetNames.get(item.asset_id) ?? '']));
  for (const page of snapshot.nodes) {
    if (page.kind !== 'page' || mode === 'tab' && page.id !== activePageId || mode === 'notebook' && notebookFor(nodes, page.id) !== notebookId) continue;
    const base = { pageId: page.id, title: page.title, excerpt: '' };
    add({ ...base, excerpt: mode === 'open' ? '' : 'Page title', kind: 'page' }, page.title);
    if (mode === 'open') continue;
    const fileName = documentNames.get(page.id);
    if (fileName && fileName !== page.title) add({ ...base, excerpt: fileName, kind: 'file' }, fileName);
    for (const object of objectsByPage.get(page.id) ?? []) {
      add({ ...base, objectId: object.id, kind: object.type === 'text' ? 'note' : 'file' }, objectText(object));
    }
    if (mode === 'tab') for (const line of inkLines) add({ ...base, kind: 'ink', inkBounds: line.bounds }, line.text);
  }
  return (input: string) => {
    const query = input.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
    const hits: SearchHit[] = [];
    if (!query && mode !== 'open') return hits;
    for (const { hit, normalized, content } of entries) {
      const index = normalized.indexOf(query);
      if (index < 0) continue;
      hits.push(hit.excerpt || mode === 'open' ? hit : { ...hit, excerpt: excerpt(content, index) });
      if (hits.length === 100) break;
    }
    return hits;
  };
}

export function searchWorkspace(snapshot: SearchSnapshot, mode: SearchMode, activePageId: string | null, input: string, inkLines?: readonly InkSearchLine[]) {
  return buildSearchIndex(snapshot, mode, activePageId, inkLines)(input);
}
