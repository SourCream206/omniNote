import { forwardRef, lazy, memo, Suspense, useEffect, useId, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import Link from '@tiptap/extension-link';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import { Color, FontSize, TextStyle } from '@tiptap/extension-text-style';
import { Bold, Italic, Underline as UnderlineIcon, List, ListChecks, Link2, MousePointer2, PenLine, Highlighter, Eraser, Hand, Scan, Undo2, Redo2, Group, Ungroup, BringToFront, SendToBack, Copy, Scissors, ClipboardPaste, Files, Trash2, Minus, Plus, Maximize2, ChevronDown, Type, StickyNote, Move, File } from 'lucide-react';
import type { Asset, Camera, CanvasBounds, CanvasObject, CanvasTool, ExtensionInfo, InkPayload, InkPoint, PageRow, TreeNode } from './types';
import { eraseInk, inkPath, pointInPolygon, roundInkPath, RoundInkPath } from './ink';
import ExtensionFrame from './ExtensionFrame';
import FullscreenControl, { type FullscreenScope } from './FullscreenControl';
import { documentViewer, previewFormats } from './documentViewers';
import { resizeObject, type ResizeEdge } from './resize';
import { darkPaper, paperLines, readableInk } from './pageColor';
import { isMousePanPress, type MousePanButton } from './mouseControls';
import CanvasScrollbar from './CanvasScrollbar';

const DocumentPreview = lazy(() => import('./DocumentPreview'));

export interface CanvasHandle { insertText(text: string): void; insertAsset(asset: Asset, presentation?: 'block' | 'printout', at?: { x: number; y: number }): Promise<void>; insertExtensionObject(extensionId: string, objectType: string, data: unknown): void; focusObject(id: string): boolean; focusInk(bounds: CanvasBounds): boolean; copySelection(): boolean; pasteClipboard(): Promise<void>; flushPendingSave(): Promise<void> }
interface Props { page: TreeNode; row: PageRow; initialObjects: CanvasObject[]; assets: Asset[]; nodes: TreeNode[]; extensions: ExtensionInfo[]; tool: CanvasTool; mousePanButton: MousePanButton; onToolChange(tool: CanvasTool): void; toolbarActions?: React.ReactNode; toolbarPortalTarget?: HTMLElement | null; showToolbar?: boolean; focusMode: boolean; splitView: boolean; onToggleFocus(scope?: FullscreenScope): void; onObjectsChange(pageId: string, objects: CanvasObject[], camera: Camera): void; onCameraChange(pageId: string, camera: Camera): void; onNavigatePage(id: string): void; onError(error: unknown): void; onAssetImported(asset: Asset): Promise<void>; onRunExtension(command: string): void; onRequestLink(): Promise<string | null> }
type Point = { x: number; y: number };
type CanvasContextMenu = { point: Point; objectId: string | null };
type LiveInk = { stroke: InkPayload; outline: RoundInkPath };
type Gesture = { kind: 'pan' | 'draw' | 'erase' | 'lasso' | 'move' | 'resize'; pointerId: number; start: Point; camera: Camera; objects: CanvasObject[]; selected: string[]; mouseButton?: number; targetId?: string; resizeEdge?: ResizeEdge; ink?: LiveInk; lasso?: Point[] };
const inkWidth = ({ width, highlighter }: InkPayload) => highlighter ? width * 3.5 : width;
const emptyDoc = (text = '') => ({ type: 'doc', content: [{ type: 'paragraph', content: text ? [{ type: 'text', text }] : [] }] });
const clone = (objects: CanvasObject[]) => objects.map((object) => ({ ...object, payload: structuredClone(object.payload) }));
const clamp = (number: number, min: number, max: number) => Math.max(min, Math.min(max, number));
type TextAppearance = { color: string | null; opacity: number };
const textAppearance = (object: CanvasObject): TextAppearance => (object.payload as { appearance?: TextAppearance }).appearance ?? { color: null, opacity: 100 };
const paperColor = (appearance: TextAppearance) => appearance.color ? `${appearance.color}${Math.round(clamp(appearance.opacity, 0, 100) * 255 / 100).toString(16).padStart(2, '0')}` : 'transparent';
const fileTileSize = { width: 112, height: 106 };
type FilePayload = { format: string; name: string; assetId: string; previewFailed?: boolean; fileTileCompact?: boolean; previewSize?: { width: number; height: number } };
function fileNeedsTile(object: CanvasObject, extensions: ExtensionInfo[]) {
  if (object.type !== 'document') return false;
  const payload = object.payload as FilePayload;
  return Boolean(payload.previewFailed || (!previewFormats.has(payload.format) && !documentViewer(payload.format, extensions)));
}
function compactFile(object: CanvasObject, previewFailed = false): CanvasObject {
  const payload = object.payload as FilePayload;
  if (payload.fileTileCompact) return previewFailed ? { ...object, payload: { ...object.payload, previewFailed: true } } : object;
  return { ...object, x: object.x + (object.width - fileTileSize.width) / 2, y: object.y + (object.height - fileTileSize.height) / 2, ...fileTileSize, payload: { ...object.payload, fileTileCompact: true, previewFailed: payload.previewFailed || previewFailed, previewSize: { width: object.width, height: object.height } } };
}
function expandFile(object: CanvasObject): CanvasObject {
  const payload = object.payload as FilePayload;
  const width = payload.previewSize?.width ?? 420;
  const height = payload.previewSize?.height ?? 320;
  return { ...object, x: object.x + (object.width - width) / 2, y: object.y + (object.height - height) / 2, width, height, payload: { ...object.payload, fileTileCompact: false } };
}
function plainTextOf(node: unknown): string {
  if (!node || typeof node !== 'object') return '';
  const value = node as { text?: string; content?: unknown[]; type?: string };
  if (typeof value.text === 'string') return value.text;
  const content = value.content?.map(plainTextOf).join(value.type === 'doc' ? '\n' : '') ?? '';
  return value.type === 'paragraph' || value.type === 'heading' ? `${content}\n` : content;
}
let canvasClipboard: CanvasObject[] = [];
let canvasClipboardText = '';

const Canvas = forwardRef<CanvasHandle, Props>(function Canvas({ page, row, initialObjects, assets, nodes, extensions, tool, mousePanButton, onToolChange, toolbarActions, toolbarPortalTarget, showToolbar = true, focusMode, splitView, onToggleFocus, onObjectsChange, onCameraChange, onNavigatePage, onError, onAssetImported, onRunExtension, onRequestLink }, ref) {
  const viewportId = useId();
  const viewport = useRef<HTMLDivElement>(null);
  const [objects, setObjects] = useState<CanvasObject[]>(initialObjects);
  const [camera, setCamera] = useState<Camera>({ x: row.camera_x, y: row.camera_y, zoom: row.camera_zoom });
  const [selected, setSelected] = useState<string[]>([]);
  const [inkSearchHighlight, setInkSearchHighlight] = useState<CanvasBounds | null>(null);
  const [activeDoc, setActiveDoc] = useState<string | null>(null);
  const liveInkPath = useRef<SVGPathElement>(null);
  const inkFrame = useRef<number | null>(null);
  const [lasso, setLasso] = useState<Point[]>([]);
  const [width, setWidth] = useState(4);
  const [color, setColor] = useState('#253454');
  const [partialEraser, setPartialEraser] = useState(false);
  const [formatOpen, setFormatOpen] = useState(true);
  const [selectedFontSize, setSelectedFontSize] = useState<{ id: string; size: string } | null>(null);
  const [selectedFontColor, setSelectedFontColor] = useState<{ id: string; color: string } | null>(null);
  const [attachmentMenuId, setAttachmentMenuId] = useState<string | null>(null);
  const [focusToolsOpen, setFocusToolsOpen] = useState(false);
  const [focusTextId, setFocusTextId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<CanvasContextMenu | null>(null);
  useEffect(() => { if (focusMode) setFocusToolsOpen(false); }, [focusMode]);
  useEffect(() => {
    if (!inkSearchHighlight) return;
    const timer = window.setTimeout(() => setInkSearchHighlight(null), 2400);
    return () => window.clearTimeout(timer);
  }, [inkSearchHighlight]);
  useEffect(() => {
    if (!contextMenu) return;
    const close = (event: PointerEvent) => { if (!(event.target as HTMLElement).closest('.canvas-context-menu')) setContextMenu(null); };
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setContextMenu(null); };
    document.addEventListener('pointerdown', close, true);
    document.addEventListener('keydown', escape);
    return () => { document.removeEventListener('pointerdown', close, true); document.removeEventListener('keydown', escape); };
  }, [contextMenu]);
  useEffect(() => {
    if (!attachmentMenuId) return;
    const close = (event: PointerEvent) => { if (!(event.target as HTMLElement).closest('.attachment-menu')) setAttachmentMenuId(null); };
    document.addEventListener('pointerdown', close, true);
    return () => document.removeEventListener('pointerdown', close, true);
  }, [attachmentMenuId]);
  const [viewportSize, setViewportSize] = useState({ width: 1000, height: 650 });
  const [localAssets, setLocalAssets] = useState(assets);
  const gesture = useRef<Gesture | null>(null);
  const rightPanMoved = useRef(false);
  const rightClickHandled = useRef(false);
  const pinch = useRef<{ distance: number; center: Point; camera: Camera } | null>(null);
  const touches = useRef(new Map<number, Point>());
  const history = useRef<{ past: CanvasObject[][]; future: CanvasObject[][] }>({ past: [], future: [] });
  const textEditStart = useRef(new Map<string, CanvasObject[]>());
  const objectsRef = useRef(objects);
  const cameraRef = useRef(camera);
  const selectedRef = useRef(selected);
  const toolRef = useRef(tool);
  toolRef.current = tool;
  const penLastSeen = useRef(-Infinity);
  const spaceHeld = useRef(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const editRevision = useRef(0);
  const savedRevision = useRef(0);
  const objectRevision = useRef(0);
  const savedObjectRevision = useRef(0);

  const updateObjects = (next: CanvasObject[]) => { objectsRef.current = next; objectRevision.current++; setObjects(next); scheduleSave(); };
  const updateCamera = (next: Camera) => { cameraRef.current = next; setCamera(next); scheduleSave(); };
  const updateSelected = (next: string[]) => { selectedRef.current = next; setSelected(next); setAttachmentMenuId((current) => current && next.includes(current) ? current : null); };
  const updateTool = (next: CanvasTool) => { toolRef.current = next; onToolChange(next); setActiveDoc(null); if (next !== 'select') updateSelected([]); };

  function saveLatest(revision: number): Promise<void> {
    const latestObjects = objectsRef.current;
    const latestCamera = cameraRef.current;
    const objectsAtSave = objectRevision.current;
    const saveObjects = objectsAtSave > savedObjectRevision.current;
    return (saveObjects ? window.whiteboard.savePage(page.id, latestObjects, latestCamera) : window.whiteboard.saveCamera(page.id, latestCamera)).then(() => {
      savedRevision.current = Math.max(savedRevision.current, revision);
      if (saveObjects) savedObjectRevision.current = Math.max(savedObjectRevision.current, objectsAtSave);
      if (revision === editRevision.current) {
        if (saveObjects) onObjectsChange(page.id, latestObjects, latestCamera);
        else onCameraChange(page.id, latestCamera);
      }
    });
  }

  function scheduleSave() {
    ++editRevision.current;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      saveTimer.current = null;
      void saveLatest(editRevision.current).catch(onError);
    }, 400);
  }

  function flushPendingSave(): Promise<void> {
    if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = null; }
    const revision = editRevision.current;
    if (revision <= savedRevision.current) return Promise.resolve();
    return saveLatest(revision);
  }

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setViewportSize({ width: entry.contentRect.width, height: entry.contentRect.height }));
    if (viewport.current) observer.observe(viewport.current);
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (editRevision.current <= savedRevision.current) return;
      try {
        window.whiteboard.savePageSync(page.id, objectsRef.current, cameraRef.current);
        savedRevision.current = editRevision.current;
      } catch (error) {
        event.preventDefault();
        event.returnValue = false;
        onError(error);
      }
    };
    window.addEventListener('beforeunload', beforeUnload);
    const flushForClose = (event: Event) => {
      const detail = (event as CustomEvent<{ waitUntil(save: Promise<void>): void }>).detail;
      detail.waitUntil(flushPendingSave());
    };
    window.addEventListener('omninote:flush-save', flushForClose);
    return () => {
      observer.disconnect();
      window.removeEventListener('beforeunload', beforeUnload);
      window.removeEventListener('omninote:flush-save', flushForClose);
      if (inkFrame.current !== null) cancelAnimationFrame(inkFrame.current);
      void flushPendingSave().catch(onError);
    };
    // Canvas is keyed by page ID; cleanup flushes its latest state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page.id]);

  useEffect(() => setLocalAssets(assets), [assets]);
  useEffect(() => {
    const current = objectsRef.current;
    const compacted = current.map((object) => object.type === 'audio' && object.height > 54 && !(object.payload as { audioCompact?: boolean }).audioCompact
      ? { ...object, y: object.y + (object.height - 54) / 2, height: 54, payload: { ...object.payload, audioCompact: true } }
      : object);
    if (compacted.some((object, index) => object !== current[index])) updateObjects(compacted);
  }, [page.id]);
  useEffect(() => {
    const current = objectsRef.current;
    const adjusted = current.map((object) => {
      if (object.type !== 'document') return object;
      if (fileNeedsTile(object, extensions)) return compactFile(object);
      return (object.payload as FilePayload).fileTileCompact ? expandFile(object) : object;
    });
    if (adjusted.some((object, index) => object !== current[index])) updateObjects(adjusted);
  }, [page.id, extensions]);

  function record(before: CanvasObject[], after = objectsRef.current) {
    if (before === after || (before.length === after.length && before.every((object, index) => object === after[index]))) return;
    history.current.past.push(before);
    if (history.current.past.length > 100) history.current.past.shift();
    history.current.future = [];
  }
  function commit(next: CanvasObject[]) { record(objectsRef.current, next); updateObjects(next); }
  function undo() {
    const previous = history.current.past.pop(); if (!previous) return;
    history.current.future.push(objectsRef.current); updateObjects(previous); updateSelected([]);
  }
  function redo() {
    const next = history.current.future.pop(); if (!next) return;
    history.current.past.push(objectsRef.current); updateObjects(next); updateSelected([]);
  }

  function centerWorld(): Point {
    const current = cameraRef.current;
    const element = viewport.current;
    return { x: ((element?.clientWidth ?? 900) / 2 - current.x) / current.zoom, y: ((element?.clientHeight ?? 600) / 2 - current.y) / current.zoom };
  }
  function createText(x: number, y: number, text = '', boxed = false) {
    const object: CanvasObject = { id: crypto.randomUUID(), page_id: page.id, type: 'text', x, y: row.paper_style === 'lines' ? Math.round(y / 32) * 32 : y, width: 300, height: boxed ? 165 : row.paper_style === 'lines' ? 36 : 28, z_index: Math.max(0, ...objectsRef.current.map((item) => item.z_index)) + 1, group_id: null, payload_version: 1, payload: { doc: emptyDoc(text), appearance: { color: boxed ? '#fff1b8' : null, opacity: 90 } } };
    commit([...objectsRef.current, object]); updateSelected([object.id]); updateTool('select');
    if (!text) setFocusTextId(object.id);
  }
  function setAppearance(id: string, appearance: TextAppearance) {
    commit(objectsRef.current.map((object) => object.id === id && object.type === 'text' ? { ...object, payload: { ...object.payload, appearance } } : object));
  }
  async function setDocumentPresentation(id: string, presentation: 'block' | 'printout') {
    const object = objectsRef.current.find((item) => item.id === id);
    if (!object || object.type !== 'document') return;
    const payload = object.payload as { assetId: string; format: string };
    if (!['pdf', 'docx'].includes(payload.format)) return;
    const width = presentation === 'printout' ? (payload.format === 'docx' ? 850 : 620) : 420;
    let height = presentation === 'printout' ? 1050 : 320;
    commit(objectsRef.current.map((item) => item.id === id ? { ...item, width, height, payload: { ...item.payload, presentation } } : item));
    setActiveDoc(null);
  }
  function resizePrintout(id: string, size: { width: number; height: number }) {
    if (![size.width, size.height].every(Number.isFinite) || size.width < 100 || size.width > 5000 || size.height < 100 || size.height > 20_000_000) return;
    const current = objectsRef.current.find((item) => item.id === id);
    if (!current || (Math.abs(current.height - size.height) < 12 && Math.abs(current.width - size.width) < 12)) return;
    updateObjects(objectsRef.current.map((item) => item.id === id ? { ...item, width: size.width, height: size.height } : item));
  }
  function fitImage(id: string, naturalWidth: number, naturalHeight: number) {
    if (!naturalWidth || !naturalHeight) return;
    const current = objectsRef.current.find((item) => item.id === id);
    if (!current || current.type !== 'image' || (current.payload as { imageFitted?: boolean }).imageFitted) return;
    const scale = Math.min(current.width / naturalWidth, current.height / naturalHeight);
    const width = Math.max(1, Math.round(naturalWidth * scale));
    const height = Math.max(1, Math.round(naturalHeight * scale));
    updateObjects(objectsRef.current.map((item) => item.id === id ? { ...item, x: item.x + (item.width - width) / 2, y: item.y + (item.height - height) / 2, width, height, payload: { ...item.payload, imageFitted: true } } : item));
  }
  function previewUnavailable(id: string) {
    const current = objectsRef.current;
    const next = current.map((object) => object.id === id && ['document', 'image', 'audio', 'video'].includes(object.type) ? compactFile({ ...object, type: 'document' }, true) : object);
    if (next.some((object, index) => object !== current[index])) updateObjects(next);
  }
  async function insertAsset(asset: Asset, presentation: 'block' | 'printout' = 'block', at?: Point) {
    const ext = asset.original_name.split('.').pop()?.toLowerCase() ?? '';
    const isImage = asset.mime_type.startsWith('image/') || ['png','jpg','jpeg','gif','webp','svg','bmp'].includes(ext);
    const isAudio = asset.mime_type.startsWith('audio/') || ['mp3','wav','m4a','ogg','oga','flac','aac','opus'].includes(ext);
    const isVideo = asset.mime_type.startsWith('video/') || ['mp4','webm','mov','m4v','ogv','avi','mkv'].includes(ext);
    const type: CanvasObject['type'] = isImage ? 'image' : isAudio ? 'audio' : isVideo ? 'video' : 'document';
    const fileTile = type === 'document' && !previewFormats.has(ext) && !documentViewer(ext, extensions);
    const printout = type === 'document' && ['pdf', 'docx'].includes(ext) && presentation === 'printout';
    const objectWidth = fileTile ? fileTileSize.width : printout ? (ext === 'docx' ? 850 : 620) : type === 'audio' ? 360 : 420;
    let objectHeight = fileTile ? fileTileSize.height : printout ? 1050 : type === 'audio' ? 54 : type === 'video' ? 270 : 320;
    const center = centerWorld();
    const offset = (objectsRef.current.filter((item) => item.type !== 'ink').length % 6) * 28;
    const object: CanvasObject = { id: crypto.randomUUID(), page_id: page.id, type, x: at?.x ?? center.x - objectWidth / 2 + offset, y: at?.y ?? center.y - (printout ? 100 : objectHeight / 2) + offset, width: objectWidth, height: objectHeight, z_index: Math.max(0, ...objectsRef.current.map((item) => item.z_index)) + 1, group_id: null, payload_version: 1, payload: { assetId: asset.id, name: asset.original_name, format: ext, presentation: printout ? 'printout' : 'block', ...(type === 'audio' ? { audioCompact: true } : {}), ...(fileTile ? { fileTileCompact: true, previewSize: { width: 420, height: 320 } } : {}) } };
    setLocalAssets((current) => [...current.filter((item) => item.id !== asset.id), asset]);
    commit([...objectsRef.current, object]); updateSelected([]); updateTool('select');
  }
  function insertExtensionObject(extensionId: string, objectType: string, data: unknown) {
    const center = centerWorld();
    const object: CanvasObject = { id: crypto.randomUUID(), page_id: page.id, type: 'extension', x: center.x - 180, y: center.y - 120, width: 360, height: 240, z_index: Math.max(0, ...objectsRef.current.map((item) => item.z_index)) + 1, group_id: null, payload_version: 1, payload: { extensionId, objectType, data } };
    commit([...objectsRef.current, object]); updateSelected([object.id]); updateTool('select');
  }
  function focusBounds(bounds: CanvasBounds) {
    const element = viewport.current;
    if (!element) return false;
    const zoom = cameraRef.current.zoom;
    const x = bounds.x + Math.min(bounds.width, element.clientWidth / zoom * 0.8) / 2;
    const y = bounds.y + Math.min(bounds.height, element.clientHeight / zoom * 0.8) / 2;
    updateCamera({ x: element.clientWidth / 2 - x * zoom, y: element.clientHeight / 2 - y * zoom, zoom });
    return true;
  }
  useImperativeHandle(ref, () => ({ insertText: (text) => { const point = centerWorld(); createText(point.x - 150, point.y - 80, text); }, insertAsset, insertExtensionObject, copySelection: () => { if (!selectedRef.current.length) return false; copySelected(); return true; }, pasteClipboard: async () => { const element = viewport.current; await pasteFromMenu({ x: (element?.clientWidth ?? 0) / 2, y: (element?.clientHeight ?? 0) / 2 }); }, focusObject: (id) => {
    const object = objectsRef.current.find((item) => item.id === id);
    if (!object || !focusBounds(object)) return false;
    setInkSearchHighlight(null);
    updateSelected([id]);
    return true;
  }, focusInk: (bounds) => {
    if (!focusBounds(bounds)) return false;
    updateSelected([]);
    setInkSearchHighlight({ ...bounds });
    return true;
  }, flushPendingSave }), [page.id]);

  function viewportOrigin(): Point {
    const element = viewport.current!;
    const rect = element.getBoundingClientRect();
    return { x: rect.left + element.clientLeft - element.scrollLeft, y: rect.top + element.clientTop - element.scrollTop };
  }
  function screen(event: { clientX: number; clientY: number }, origin = viewportOrigin()): Point { return { x: event.clientX - origin.x, y: event.clientY - origin.y }; }
  function world(point: Point, cam = cameraRef.current): Point { return { x: (point.x - cam.x) / cam.zoom, y: (point.y - cam.y) / cam.zoom }; }
  function sample(event: PointerEvent, point: Point): InkPoint { return { ...point, pressure: event.pointerType === 'mouse' ? 0.5 : clamp(event.pressure || 0.01, 0.01, 1), tiltX: event.tiltX || 0, tiltY: event.tiltY || 0, timestamp: event.timeStamp }; }

  function paintLiveInk(ink: LiveInk) {
    liveInkPath.current?.setAttribute('d', ink.outline.update(ink.stroke.points));
  }

  function clearLiveInk() {
    if (inkFrame.current !== null) { cancelAnimationFrame(inkFrame.current); inkFrame.current = null; }
    liveInkPath.current?.removeAttribute('d');
  }
  function zoomAt(factor: number, origin: Point) {
    const old = cameraRef.current;
    const nextZoom = clamp(old.zoom * factor, 0.2, 4);
    updateCamera({ x: origin.x - (origin.x - old.x) * nextZoom / old.zoom, y: origin.y - (origin.y - old.y) * nextZoom / old.zoom, zoom: nextZoom });
  }

  function startObjectGesture(event: React.PointerEvent, object: CanvasObject, kind: 'move' | 'resize', resizeEdge?: ResizeEdge) {
    if (event.button !== 0) return;
    const explicitHandle = Boolean((event.target as HTMLElement).closest('.audio-move-handle, .note-move-handle'));
    if (toolRef.current !== 'select' && object.type !== 'text' && !explicitHandle) return;
    event.stopPropagation(); event.preventDefault();
    const group = object.group_id ? objectsRef.current.filter((item) => item.group_id === object.group_id).map((item) => item.id) : [object.id];
    const nextSelected = event.shiftKey ? [...new Set([...selectedRef.current, ...group])] : selectedRef.current.includes(object.id) ? selectedRef.current : group;
    updateSelected(nextSelected);
    const point = world(screen(event.nativeEvent));
    gesture.current = { kind, pointerId: event.pointerId, start: point, camera: cameraRef.current, objects: objectsRef.current, selected: nextSelected, targetId: object.id, resizeEdge };
    viewport.current?.setPointerCapture(event.pointerId);
  }

  function onPointerDown(event: React.PointerEvent<HTMLDivElement>) {
    if (event.pointerType === 'pen') penLastSeen.current = performance.now();
    if (event.pointerType === 'touch') {
      if (performance.now() - penLastSeen.current < 700) return;
      touches.current.set(event.pointerId, screen(event.nativeEvent));
      if (touches.current.size === 2) {
        cancelCurrentGesture();
        const points = [...touches.current.values()];
        pinch.current = { distance: Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y), center: { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 }, camera: cameraRef.current };
        viewport.current?.setPointerCapture(event.pointerId);
        return;
      }
    }
    if (gesture.current || pinch.current) return;
    const mousePan = isMousePanPress(event.nativeEvent, mousePanButton);
    if (event.pointerType === 'mouse' && event.button !== 0 && !mousePan) return;
    const point = screen(event.nativeEvent);
    const position = world(point);
    const eraserButton = event.pointerType === 'pen' && (event.button === 5 || (event.buttons & 32) !== 0);
    const currentTool = spaceHeld.current || mousePan ? 'hand' : eraserButton ? 'eraser' : toolRef.current;
    if (currentTool === 'text') {
      if ((event.target as HTMLElement).closest('.canvas-object')) return;
      createText(position.x, position.y); return;
    }
    if (currentTool === 'select') { updateSelected([]); setActiveDoc(null); return; }
    event.preventDefault();
    viewport.current?.setPointerCapture(event.pointerId);
    const kind: Gesture['kind'] = currentTool === 'hand' ? 'pan' : currentTool === 'eraser' ? 'erase' : currentTool === 'lasso' ? 'lasso' : 'draw';
    let ink: LiveInk | undefined;
    if (kind === 'draw') {
      const inputZoom = cameraRef.current.zoom;
      const stroke: InkPayload = { points: [sample(event.nativeEvent, position)], color, width, highlighter: currentTool === 'highlighter', brush: 'round', inputZoom };
      ink = { stroke, outline: new RoundInkPath(inkWidth(stroke), inputZoom) };
    }
    gesture.current = { kind, pointerId: event.pointerId, start: kind === 'pan' ? point : position, camera: cameraRef.current, objects: objectsRef.current, selected: selectedRef.current, mouseButton: mousePan ? event.button : undefined, ink, lasso: [position] };
    if (ink) {
      liveInkPath.current?.setAttribute('fill', readableInk(ink.stroke.color, row.paper_color, ink.stroke.highlighter));
      liveInkPath.current?.setAttribute('opacity', ink.stroke.highlighter ? '0.35' : '1');
      paintLiveInk(ink);
    }
    if (kind === 'lasso') setLasso([position]);
    if (kind === 'erase') updateObjects(eraseInk(objectsRef.current, position.x, position.y, 12 / cameraRef.current.zoom, partialEraser));
  }

  function onPointerMove(event: React.PointerEvent<HTMLDivElement>) {
    if (event.pointerType === 'pen') penLastSeen.current = performance.now();
    if (event.pointerType === 'touch' && touches.current.has(event.pointerId)) touches.current.set(event.pointerId, screen(event.nativeEvent));
    if (pinch.current && touches.current.size >= 2) {
      const points = [...touches.current.values()];
      const center = { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 };
      const distance = Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
      const base = pinch.current;
      const zoom = clamp(base.camera.zoom * distance / Math.max(1, base.distance), 0.2, 4);
      const anchor = world(base.center, base.camera);
      updateCamera({ x: center.x - anchor.x * zoom, y: center.y - anchor.y * zoom, zoom });
      return;
    }
    const current = gesture.current;
    if (!current || event.pointerId !== current.pointerId) return;
    const ink = current.ink;
    if (ink) {
      const origin = viewportOrigin();
      const coalesced = event.nativeEvent.getCoalescedEvents?.();
      for (const item of coalesced?.length ? coalesced : [event.nativeEvent]) {
        ink.stroke.points.push(sample(item, world(screen(item, origin))));
      }
      if (inkFrame.current === null) inkFrame.current = requestAnimationFrame(() => {
        inkFrame.current = null;
        if (gesture.current === current) paintLiveInk(ink);
      });
      return;
    }
    const point = screen(event.nativeEvent);
    const position = world(point);
    if (current.kind === 'pan') {
      if (current.mouseButton === 2 && Math.hypot(point.x - current.start.x, point.y - current.start.y) > 4) { rightPanMoved.current = true; setContextMenu(null); }
      updateCamera({ ...current.camera, x: current.camera.x + point.x - current.start.x, y: current.camera.y + point.y - current.start.y });
      return;
    }
    if (current.kind === 'move') { const dx = position.x - current.start.x; const dy = position.y - current.start.y; updateObjects(current.objects.map((object) => current.selected.includes(object.id) ? { ...object, x: object.x + dx, y: object.y + dy } : object)); return; }
    if (current.kind === 'resize') { const dx = position.x - current.start.x; const dy = position.y - current.start.y; updateObjects(current.objects.map((object) => object.id === current.targetId ? resizeObject(object, current.resizeEdge ?? 'se', dx, dy) : object)); return; }
    if (current.kind === 'erase') { updateObjects(eraseInk(objectsRef.current, position.x, position.y, 12 / cameraRef.current.zoom, partialEraser)); return; }
    if (current.kind === 'lasso') { current.lasso!.push(position); setLasso([...current.lasso!]); return; }
  }

  function onPointerUp(event: React.PointerEvent<HTMLDivElement>) {
    if (event.pointerType === 'touch') { touches.current.delete(event.pointerId); if (touches.current.size < 2) pinch.current = null; }
    const current = gesture.current;
    if (!current || event.pointerId !== current.pointerId) return;
    if (current.mouseButton === 2 && !rightPanMoved.current) {
      rightClickHandled.current = true;
      showCanvasMenu(screen(event.nativeEvent), event.target as HTMLElement);
    }
    if (current.ink) {
      const { stroke } = current.ink;
      const { points, width } = stroke;
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const point of points) { minX = Math.min(minX, point.x); minY = Math.min(minY, point.y); maxX = Math.max(maxX, point.x); maxY = Math.max(maxY, point.y); }
      minX -= width * 2; minY -= width * 2; maxX += width * 2; maxY += width * 2;
      const object: CanvasObject = { id: crypto.randomUUID(), page_id: page.id, type: 'ink', x: minX, y: minY, width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY), z_index: Math.max(0, ...objectsRef.current.map((item) => item.z_index)) + 1, group_id: null, payload_version: 1, payload: { ...stroke, points: points.map((point) => ({ ...point, x: point.x - minX, y: point.y - minY })) } };
      updateObjects([...objectsRef.current, object]);
      record(current.objects);
      clearLiveInk();
    } else if (current.kind === 'lasso') {
      const polygon = current.lasso ?? [];
      updateSelected(objectsRef.current.filter((object) => pointInPolygon({ x: object.x + object.width / 2, y: object.y + object.height / 2 }, polygon)).map((object) => object.id));
      setLasso([]);
    } else if (['move','resize','erase'].includes(current.kind)) record(current.objects);
    gesture.current = null;
    if (current.kind === 'resize' && current.targetId) {
      const id = current.targetId;
      requestAnimationFrame(() => {
        const content = [...(viewport.current?.querySelectorAll<HTMLElement>('.canvas-object.object-text') ?? [])].find((element) => element.dataset.objectId === id)?.querySelector<HTMLElement>('.rich-content');
        if (content) fitPlainText(id, content.getBoundingClientRect().height / cameraRef.current.zoom);
      });
    }
    try { viewport.current?.releasePointerCapture(event.pointerId); } catch { /* already released */ }
  }

  function cancelCurrentGesture() {
    const current = gesture.current;
    if (!current) return;
    if (current.kind === 'pan') updateCamera(current.camera);
    if (['move', 'resize', 'erase'].includes(current.kind)) updateObjects(current.objects);
    clearLiveInk();
    setLasso([]);
    gesture.current = null;
  }

  function onPointerCancel(event: React.PointerEvent<HTMLDivElement>) {
    if (event.pointerType === 'touch') { touches.current.delete(event.pointerId); if (touches.current.size < 2) pinch.current = null; }
    if (gesture.current?.pointerId !== event.pointerId) return;
    cancelCurrentGesture();
    try { viewport.current?.releasePointerCapture(event.pointerId); } catch { /* already released */ }
  }

  function onWheel(event: React.WheelEvent) {
    if ((event.target as HTMLElement).closest('.canvas-object.doc-active')) return;
    event.preventDefault();
    zoomAt(Math.exp(-event.deltaY * 0.0015), screen(event.nativeEvent));
  }
  async function onDrop(event: React.DragEvent) {
    event.preventDefault();
    event.stopPropagation();
    const point = world(screen(event.nativeEvent));
    const files = Array.from(event.dataTransfer.files);
    const presentation = event.shiftKey ? 'printout' : 'block';
    for (const [index, file] of files.entries()) {
      try {
        const asset = await window.whiteboard.importAsset(file.name, file.type, new Uint8Array(await file.arrayBuffer()));
        await insertAsset(asset, presentation, { x: point.x + index * 24, y: point.y + index * 24 });
        await onAssetImported(asset);
      } catch (error) { onError(error); }
    }
    if (!files.length) {
      const text = event.dataTransfer.getData('text/plain').trim();
      if (text && !nodes.some((node) => node.id === text)) createText(point.x, point.y, text);
    }
  }

  function showCanvasMenu(point: Point, target: HTMLElement) {
    const position = world(point);
    const objectId = target.closest<HTMLElement>('.canvas-object')?.dataset.objectId ?? null;
    const object = objectsRef.current.find((item) => item.id === objectId) ?? [...objectsRef.current].sort((a, b) => b.z_index - a.z_index).find((item) => position.x >= item.x && position.x <= item.x + item.width && position.y >= item.y && position.y <= item.y + item.height);
    if (object && !selectedRef.current.includes(object.id)) updateSelected(object.group_id ? objectsRef.current.filter((item) => item.group_id === object.group_id).map((item) => item.id) : [object.id]);
    setContextMenu({ point, objectId: object?.id ?? null });
    setAttachmentMenuId(null);
  }

  function onViewportContextMenu(event: React.MouseEvent<HTMLDivElement>) {
    event.preventDefault();
    if ((event.target as HTMLElement).closest('.canvas-context-menu') || mousePanButton === 'right' && event.button === 2 && (gesture.current?.mouseButton === 2 || rightPanMoved.current || rightClickHandled.current)) return;
    showCanvasMenu(screen(event.nativeEvent), event.target as HTMLElement);
  }

  function groupSelected() { if (selectedRef.current.length < 2) return; const groupId = crypto.randomUUID(); commit(objectsRef.current.map((object) => selectedRef.current.includes(object.id) ? { ...object, group_id: groupId } : object)); }
  function ungroupSelected() { commit(objectsRef.current.map((object) => selectedRef.current.includes(object.id) ? { ...object, group_id: null } : object)); }
  function zOrder(front: boolean) { const top = Math.max(0, ...objectsRef.current.map((item) => item.z_index)); const bottom = Math.min(0, ...objectsRef.current.map((item) => item.z_index)); commit(objectsRef.current.map((object) => selectedRef.current.includes(object.id) ? { ...object, z_index: front ? top + 1 : bottom - 1 } : object)); }
  function deleteSelected() { commit(objectsRef.current.filter((object) => !selectedRef.current.includes(object.id))); updateSelected([]); }
  function copySelected() {
    canvasClipboard = clone(objectsRef.current.filter((object) => selectedRef.current.includes(object.id)));
    if (!canvasClipboard.length) return;
    const text = canvasClipboard.map((object) => object.type === 'text' ? plainTextOf((object.payload as { doc: unknown }).doc) : (object.payload as { name?: string }).name ?? '').filter(Boolean).join('\n').trim();
    canvasClipboardText = text;
    if (canvasClipboard.length === 1 && canvasClipboard[0].type === 'image') {
      void window.whiteboard.copyImage((canvasClipboard[0].payload as { assetId: string }).assetId).catch((error) => { onError(error); return window.whiteboard.copyText(text); });
    } else void window.whiteboard.copyText(text).catch(onError);
  }
  function cutSelected() { if (selectedRef.current.length) { copySelected(); deleteSelected(); } }
  function paste(at?: Point) {
    if (!canvasClipboard.length) return;
    const groups = new Map<string, string>();
    const minX = Math.min(...canvasClipboard.map((object) => object.x));
    const minY = Math.min(...canvasClipboard.map((object) => object.y));
    const copies = canvasClipboard.map((object) => {
      if (object.group_id && !groups.has(object.group_id)) groups.set(object.group_id, crypto.randomUUID());
      return { ...object, id: crypto.randomUUID(), page_id: page.id, x: at ? at.x + object.x - minX : object.x + 28, y: at ? at.y + object.y - minY : object.y + 28, group_id: object.group_id ? groups.get(object.group_id)! : null };
    });
    commit([...objectsRef.current, ...copies]); updateSelected(copies.map((item) => item.id)); canvasClipboard = clone(copies);
  }
  function duplicateSelected() {
    if (!selectedRef.current.length) return;
    const previous = canvasClipboard;
    canvasClipboard = clone(objectsRef.current.filter((object) => selectedRef.current.includes(object.id)));
    paste();
    canvasClipboard = previous;
  }
  async function pasteFromMenu(point: Point) {
    try {
      const clipboard = await window.whiteboard.readClipboard();
      if (clipboard.image?.length) {
        const asset = await window.whiteboard.importAsset('Pasted image.png', 'image/png', clipboard.image);
        await insertAsset(asset, 'block', world(point));
        await onAssetImported(asset);
      } else if (canvasClipboard.length && clipboard.text.replace(/\r\n/g, '\n') === canvasClipboardText.replace(/\r\n/g, '\n')) paste(world(point));
      else if (clipboard.text) { const position = world(point); createText(position.x, position.y, clipboard.text); }
    } catch (error) { onError(error); }
  }
  function updateText(id: string, doc: unknown) { updateObjects(objectsRef.current.map((object) => object.id === id ? { ...object, payload: { ...object.payload, doc } } : object)); }
  function fitPlainText(id: string, height: number) {
    const nextHeight = Math.max(28, Math.ceil(height + 4));
    const current = objectsRef.current.find((object) => object.id === id);
    if (!current || current.type !== 'text' || textAppearance(current).color || gesture.current?.targetId === id && gesture.current.kind === 'resize' || nextHeight <= current.height) return;
    updateObjects(objectsRef.current.map((object) => object.id === id ? { ...object, height: nextHeight } : object));
  }
  function beginTextEdit(id: string) { if (!textEditStart.current.has(id)) textEditStart.current.set(id, objectsRef.current); }
  function endTextEdit(id: string) { const before = textEditStart.current.get(id); if (before) { record(before); textEditStart.current.delete(id); } }

  useEffect(() => {
    const keydown = (event: KeyboardEvent) => {
      if (!showToolbar) return;
      const target = event.target as HTMLElement;
      const editing = target.closest('.ProseMirror, input, textarea, select');
      if (event.code === 'Space' && !editing) { spaceHeld.current = true; event.preventDefault(); }
      if (editing) return;
      const command = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      if (command && key === 'z') { event.preventDefault(); event.shiftKey ? redo() : undo(); }
      else if (command && key === 'y') { event.preventDefault(); redo(); }
      else if (command && key === 'x' && selectedRef.current.length) { event.preventDefault(); cutSelected(); }
      else if (command && key === 'g') { event.preventDefault(); event.shiftKey ? ungroupSelected() : groupSelected(); }
      else if (key === 'delete' || key === 'backspace') { if (selectedRef.current.length) { event.preventDefault(); deleteSelected(); } }
      else if (key === 'escape') { updateSelected([]); setActiveDoc(null); }
    };
    const keyup = (event: KeyboardEvent) => { if (event.code === 'Space') spaceHeld.current = false; };
    window.addEventListener('keydown', keydown); window.addEventListener('keyup', keyup);
    return () => { window.removeEventListener('keydown', keydown); window.removeEventListener('keyup', keyup); };
  }, [showToolbar]);

  useEffect(() => {
    const pasteFromClipboard = (event: ClipboardEvent) => {
      if (!showToolbar) return;
      const clipboard = event.clipboardData;
      if (!clipboard || (event.target as HTMLElement).closest('input, textarea, select')) return;
      const files = Array.from(clipboard.items).filter((item) => item.kind === 'file').map((item) => item.getAsFile()).filter((file): file is File => Boolean(file));
      if (files.length) {
        event.preventDefault();
        void (async () => {
          for (const file of files) {
            try {
              const ext = file.type.split('/')[1]?.replace('jpeg', 'jpg') || 'png';
              const name = file.name && file.name !== 'image.png' ? file.name : `Pasted ${file.type.startsWith('image/') ? 'image' : 'file'}.${ext}`;
              const asset = await window.whiteboard.importAsset(name, file.type, new Uint8Array(await file.arrayBuffer()));
              await insertAsset(asset);
              await onAssetImported(asset);
            } catch (error) { onError(error); }
          }
        })();
        return;
      }
      if ((event.target as HTMLElement).closest('.ProseMirror')) return;
      const text = clipboard.getData('text/plain');
      if (text && text === canvasClipboardText && canvasClipboard.length) { event.preventDefault(); paste(); return; }
      if (text) { event.preventDefault(); const point = centerWorld(); createText(point.x - 150, point.y - 80, text); }
      else if (canvasClipboard.length) { event.preventDefault(); paste(); }
    };
    document.addEventListener('paste', pasteFromClipboard);
    return () => document.removeEventListener('paste', pasteFromClipboard);
  }, [page.id, onAssetImported, showToolbar]);

  const margin = 250;
  const worldView = { minX: (-camera.x - margin) / camera.zoom, minY: (-camera.y - margin) / camera.zoom, maxX: (viewportSize.width - camera.x + margin) / camera.zoom, maxY: (viewportSize.height - camera.y + margin) / camera.zoom };
  const visibleObjects = useMemo(() => objects.filter((object) => object.x + object.width >= worldView.minX && object.y + object.height >= worldView.minY && object.x <= worldView.maxX && object.y <= worldView.maxY).sort((a, b) => a.z_index - b.z_index), [objects, worldView.minX, worldView.minY, worldView.maxX, worldView.maxY]);
  const worldStyle = { transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.zoom})` };
  const selectedObject = objects.find((object) => selected.includes(object.id));
  const contextObject = contextMenu?.objectId ? objects.find((object) => object.id === contextMenu.objectId) : null;
  const viewerFor = (format: string) => documentViewer(format, extensions);

  const toolbar = showToolbar && (!focusMode || focusToolsOpen) && <div className={`canvas-toolbar ${focusMode ? 'focus-floating' : ''}`}>
      <div className="tool-group"><ToolButton icon={<MousePointer2 size={16} />} name="Select" tool="select" active={tool} onClick={updateTool} /><ToolButton icon={<Type size={16} />} name="Text" tool="text" active={tool} onClick={updateTool} /><button title="Add sticky note" onClick={() => { const point = centerWorld(); createText(point.x - 150, point.y - 80, '', true); }}><StickyNote size={16} /><span>Sticky Note</span></button></div>
      <div className="toolbar-divider" />
      <div className="tool-group"><ToolButton icon={<PenLine size={16} />} name="Pen" tool="pen" active={tool} onClick={updateTool} /><ToolButton icon={<Highlighter size={16} />} name="Highlight" tool="highlighter" active={tool} onClick={updateTool} /><ToolButton icon={<Eraser size={16} />} name="Erase" tool="eraser" active={tool} onClick={updateTool} /><ToolButton icon={<Scan size={16} />} name="Lasso" tool="lasso" active={tool} onClick={updateTool} /><ToolButton icon={<Hand size={16} />} name="Pan" tool="hand" active={tool} onClick={updateTool} /></div>
      <div className="toolbar-divider" />
      <div className="tool-group"><label className="color-control" title="Ink color"><input type="color" value={color} onChange={(event) => setColor(event.target.value)} /></label><input className="width-slider" aria-label="Pen width" type="range" min="1" max="24" value={width} onChange={(event) => setWidth(Number(event.target.value))} /><span className="width-value">{width}px</span>{tool === 'eraser' && <label className="partial-toggle"><input type="checkbox" checked={partialEraser} onChange={(event) => setPartialEraser(event.target.checked)} /> Partial</label>}</div>
        <div className="toolbar-spacer" />
        {toolbarActions && <div className="canvas-toolbar-actions">{toolbarActions}</div>}
      <div className="tool-group right"><button title="Undo" onClick={undo}><Undo2 size={16} /></button><button title="Redo" onClick={redo}><Redo2 size={16} /></button>{selectedObject?.type === 'text' && <button title="Toggle text formatting" aria-expanded={formatOpen} onClick={() => setFormatOpen((open) => !open)}><Type size={16} /></button>}<FullscreenControl splitView={splitView} onEnter={onToggleFocus} /></div>
      {extensions.filter((item) => item.enabled).flatMap((item) => item.manifest.contributes.toolbar ?? []).map((entry) => <button className="extension-command" key={entry.command} onClick={() => onRunExtension(entry.command)}>{entry.label}</button>)}
    </div>;
  return <div className={`canvas-shell ${focusMode ? 'focus-canvas' : ''}`}>
    {focusMode && showToolbar && <div className="focus-controls"><button aria-expanded={focusToolsOpen} onClick={() => setFocusToolsOpen((open) => !open)}>Tools <ChevronDown size={14} /></button></div>}
    {toolbar && (toolbarPortalTarget && !focusMode ? createPortal(toolbar, toolbarPortalTarget) : toolbar)}
    {selectedObject?.type === 'text' && formatOpen && (!focusMode || focusToolsOpen) && <RichToolbar selectedObject={selectedObject} fontSize={selectedFontSize?.id === selectedObject.id ? selectedFontSize.size : ''} fontColor={selectedFontColor?.id === selectedObject.id ? selectedFontColor.color : '#263550'} onAction={(action) => { if (selectedObject?.type === 'text') document.dispatchEvent(new CustomEvent('whiteboard:text-command', { detail: { id: selectedObject.id, action } })); }} onRequestLink={onRequestLink} appearance={textAppearance(selectedObject)} onAppearance={(appearance) => setAppearance(selectedObject.id, appearance)} />}
    <div className="canvas-workspace">
    <div id={viewportId} ref={viewport} className="canvas-viewport" data-tool={tool} data-paper={row.paper_style} data-dark-paper={darkPaper(row.paper_color)} onPointerDownCapture={(event) => { if (event.pointerType === 'mouse' && event.button === 2) { rightPanMoved.current = false; rightClickHandled.current = false; } }} onPointerDown={(event) => { if (contextMenu) setContextMenu(null); onPointerDown(event); }} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerCancel} onLostPointerCapture={onPointerCancel} onWheel={onWheel} onDragOver={(event) => event.preventDefault()} onDrop={onDrop} onContextMenu={onViewportContextMenu} style={{ '--ui-paper': row.paper_color, '--ui-paper-line': paperLines(row.paper_color), '--paper-foreground': darkPaper(row.paper_color) ? '#ffffff' : '#182334' } as React.CSSProperties}>
      {row.paper_style !== 'blank' && <div className={`paper-pattern paper-${row.paper_style}`} aria-hidden="true" style={{ backgroundSize: row.paper_style === 'lines' ? `100% ${32 * camera.zoom}px` : `${24 * camera.zoom}px ${24 * camera.zoom}px`, transform: `translate(${row.paper_style === 'lines' ? 0 : camera.x % (24 * camera.zoom)}px, ${camera.y % ((row.paper_style === 'lines' ? 32 : 24) * camera.zoom)}px)` }} />}
      <div className="canvas-world" style={worldStyle}>
        {inkSearchHighlight && <div className="ink-search-highlight" aria-hidden="true" style={{ left: inkSearchHighlight.x - 4, top: inkSearchHighlight.y - 4, width: inkSearchHighlight.width + 8, height: inkSearchHighlight.height + 8 }} />}
        {visibleObjects.map((object) => <div key={object.id} className={`canvas-object object-${object.type} ${selected.includes(object.id) ? 'selected' : ''} ${activeDoc === object.id ? 'doc-active' : ''} ${object.type === 'text' && textAppearance(object).color && textAppearance(object).opacity > 0 ? 'boxed-note' : ''} ${object.type === 'document' && (object.payload as { presentation?: string }).presentation === 'printout' ? `printout printout-${(object.payload as { format: string }).format}` : ''} ${fileNeedsTile(object, extensions) ? 'file-tile-object' : ''}`} data-object-id={object.id} style={{ left: object.x, top: object.y, width: object.width, height: object.height, zIndex: attachmentMenuId === object.id ? 2147483646 : object.z_index, ...(object.type === 'text' ? { backgroundColor: paperColor(textAppearance(object)) } : {}) }} onPointerDown={(event) => { if (tool === 'select' && object.type !== 'text') startObjectGesture(event, object, 'move'); }}>
          {object.type !== 'ink' && object.type !== 'text' && selected.includes(object.id) && tool === 'select' && <div className="attachment-menu" onPointerDown={(event) => event.stopPropagation()}><button className="attachment-menu-trigger" type="button" title="Attachment options" aria-label={`Options for ${(object.payload as { name?: string }).name ?? object.type}`} aria-expanded={attachmentMenuId === object.id} onClick={() => { updateSelected([object.id]); setAttachmentMenuId(attachmentMenuId === object.id ? null : object.id); }}><ChevronDown size={14} /></button>{attachmentMenuId === object.id && <div className="attachment-popover"><strong>{(object.payload as { name?: string }).name ?? object.type}</strong>{object.type !== 'extension' && <button onClick={() => { setAttachmentMenuId(null); window.whiteboard.openOriginal((object.payload as { assetId: string }).assetId).catch(onError); }}>Open original</button>}{(object.type === 'extension' || (object.type === 'document' && !fileNeedsTile(object, extensions))) && <button onClick={() => { setAttachmentMenuId(null); setActiveDoc(activeDoc === object.id ? null : object.id); updateSelected([object.id]); }}>{activeDoc === object.id ? 'Exit interaction' : 'Interact with content'}</button>}{object.type === 'document' && !fileNeedsTile(object, extensions) && ['pdf','docx'].includes((object.payload as { format: string }).format) && <button onClick={() => { setAttachmentMenuId(null); setDocumentPresentation(object.id, (object.payload as { presentation?: string }).presentation === 'printout' ? 'block' : 'printout').catch(onError); }}>Show as {(object.payload as { presentation?: string }).presentation === 'printout' ? 'embedded block' : 'page printout'}</button>}</div>}</div>}
          {object.type === 'text' && <><TextBlock object={object} autoFocus={focusTextId === object.id} onChange={(doc) => updateText(object.id, doc)} onHeightChange={(height) => fitPlainText(object.id, height)} onFontSizeChange={(size) => setSelectedFontSize({ id: object.id, size })} onFontColorChange={(color) => setSelectedFontColor({ id: object.id, color })} onNavigatePage={onNavigatePage} onOpenExternal={(url) => window.whiteboard.openExternal(url).catch(onError)} onSelect={() => { updateSelected([object.id]); if (toolRef.current === 'text') updateTool('select'); }} onBeginEdit={() => beginTextEdit(object.id)} onEndEdit={() => endTextEdit(object.id)} /><button className="note-move-handle" title="Drag to move note" aria-label="Drag to move note" onPointerDown={(event) => startObjectGesture(event, object, 'move')}><Move size={14} /></button></>}
          {object.type === 'ink' && <svg className="ink-svg" viewBox={`0 0 ${object.width} ${object.height}`} overflow="visible" onPointerDown={(event) => startObjectGesture(event, object, 'move')}><InkShape payload={object.payload as InkPayload} paperColor={row.paper_color} /></svg>}
          {object.type === 'image' && <ImageBlock assetId={(object.payload as { assetId: string }).assetId} onLoad={(width, height) => fitImage(object.id, width, height)} onPreviewFailure={() => previewUnavailable(object.id)} />}
          {(object.type === 'audio' || object.type === 'video') && <MediaBlock object={object} asset={localAssets.find((asset) => asset.id === (object.payload as { assetId: string }).assetId)} onSelect={() => { if (toolRef.current === 'select') updateSelected([object.id]); }} onMove={(event) => startObjectGesture(event, object, 'move')} onPreviewFailure={() => previewUnavailable(object.id)} />}
          {object.type === 'document' && (fileNeedsTile(object, extensions) ? <FileTile name={(object.payload as FilePayload).name} /> : <Suspense fallback={<div className="document-loading">Loading preview…</div>}><DocumentPreview object={object} asset={localAssets.find((asset) => asset.id === (object.payload as { assetId: string }).assetId)} viewer={viewerFor((object.payload as { format: string }).format)} interactive={activeDoc === object.id} camera={camera} onContentSize={(size) => resizePrintout(object.id, size)} onPreviewFailure={() => previewUnavailable(object.id)} onError={onError} /></Suspense>)}
          {object.type === 'extension' && <ExtensionObject object={object} extensions={extensions} interactive={activeDoc === object.id} onError={onError} />}
          {selected.includes(object.id) && tool === 'select' && object.type !== 'ink' && (['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'] as ResizeEdge[]).map((edge) => <div key={edge} className={`resize-handle resize-${edge}`} role="button" aria-label={`Resize ${edge} edge`} onPointerDown={(event) => startObjectGesture(event, object, 'resize', edge)} />)}
        </div>)}
        <svg className="live-ink" overflow="visible" aria-hidden="true"><path ref={liveInkPath} /></svg>
        {lasso.length > 1 && <svg className="lasso-overlay" overflow="visible"><polyline points={lasso.map((point) => `${point.x},${point.y}`).join(' ')} fill="none" stroke="#4471d0" strokeWidth={2 / camera.zoom} strokeDasharray="5 4" /></svg>}
      </div>
      {contextMenu && <div className="canvas-context-menu" role="menu" aria-label={contextObject ? 'Object actions' : 'Canvas actions'} style={{ left: Math.max(8, Math.min(contextMenu.point.x, viewportSize.width - 188)), top: Math.max(8, Math.min(contextMenu.point.y, viewportSize.height - (contextObject ? 310 : 128))) }} onPointerDown={(event) => event.stopPropagation()} onWheel={(event) => event.stopPropagation()} onContextMenu={(event) => event.preventDefault()}>
        {contextObject ? <>
          <button role="menuitem" onClick={() => { copySelected(); setContextMenu(null); }}><Copy size={15} /> Copy</button>
          <button role="menuitem" onClick={() => { cutSelected(); setContextMenu(null); }}><Scissors size={15} /> Cut</button>
          <button role="menuitem" onClick={() => { duplicateSelected(); setContextMenu(null); }}><Files size={15} /> Duplicate</button>
          <button role="menuitem" onClick={() => { void pasteFromMenu(contextMenu.point); setContextMenu(null); }}><ClipboardPaste size={15} /> Paste here</button>
          <div className="context-menu-separator" />
          {selected.length > 1 && <button role="menuitem" onClick={() => { groupSelected(); setContextMenu(null); }}><Group size={15} /> Group</button>}
          {selected.some((id) => objects.find((object) => object.id === id)?.group_id) && <button role="menuitem" onClick={() => { ungroupSelected(); setContextMenu(null); }}><Ungroup size={15} /> Ungroup</button>}
          <button role="menuitem" onClick={() => { zOrder(true); setContextMenu(null); }}><BringToFront size={15} /> Bring to front</button>
          <button role="menuitem" onClick={() => { zOrder(false); setContextMenu(null); }}><SendToBack size={15} /> Send to back</button>
          <div className="context-menu-separator" />
          <button className="danger" role="menuitem" onClick={() => { deleteSelected(); setContextMenu(null); }}><Trash2 size={15} /> Delete</button>
        </> : <>
          <button role="menuitem" onClick={() => { void pasteFromMenu(contextMenu.point); setContextMenu(null); }}><ClipboardPaste size={15} /> Paste here</button>
          <div className="context-menu-separator" />
          <button role="menuitem" onClick={() => { const point = world(contextMenu.point); createText(point.x, point.y, '', true); setContextMenu(null); }}><StickyNote size={15} /> Add sticky note</button>
          <button role="menuitem" onClick={() => { const point = world(contextMenu.point); createText(point.x, point.y); setContextMenu(null); }}><Type size={15} /> Add text</button>
        </>}
      </div>}
      <div className="canvas-zoom"><button onClick={() => zoomAt(0.8, { x: viewportSize.width / 2, y: viewportSize.height / 2 })}><Minus size={15} /></button><span>{Math.round(camera.zoom * 100)}%</span><button onClick={() => zoomAt(1.25, { x: viewportSize.width / 2, y: viewportSize.height / 2 })}><Plus size={15} /></button><button title="Reset view" onClick={() => updateCamera({ x: 0, y: 0, zoom: 1 })}><Maximize2 size={15} /></button></div>
    </div>
    <CanvasScrollbar canvasId={viewportId} height={viewportSize.height} objects={objects} camera={camera} onScroll={(top) => {
      const current = cameraRef.current;
      const y = -top * current.zoom;
      if (y !== current.y) updateCamera({ ...current, y });
    }} />
    </div>
  </div>;
});
export default Canvas;

const InkShape = memo(function InkShape({ payload, paperColor }: { payload: InkPayload; paperColor: string }) {
  const width = inkWidth(payload);
  const path = payload.brush === 'round' ? roundInkPath(payload.points, width, payload.inputZoom) : inkPath(payload.points, width);
  return <path d={path} fill={readableInk(payload.color, paperColor, payload.highlighter)} style={{ '--stored-ink-color': payload.color } as React.CSSProperties} opacity={payload.highlighter ? 0.35 : 1} />;
});

function ToolButton({ icon, name, tool, active, onClick }: { icon: React.ReactNode; name: string; tool: CanvasTool; active: CanvasTool; onClick(tool: CanvasTool): void }) { return <button title={name} aria-pressed={active === tool} className={active === tool ? 'active' : ''} onClick={() => onClick(tool)}>{icon}<span>{name}</span></button>; }

function RichToolbar({ selectedObject, fontSize, fontColor, onAction, onRequestLink, appearance, onAppearance }: { selectedObject?: CanvasObject; fontSize: string; fontColor: string; onAction(action: string): void; onRequestLink(): Promise<string | null>; appearance: TextAppearance; onAppearance(value: TextAppearance): void }) {
  const active = selectedObject?.type === 'text';
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const appearanceRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setAppearanceOpen(false);
  }, [selectedObject?.id]);
  useEffect(() => {
    if (!appearanceOpen) return;
    const close = (event: PointerEvent) => { if (!appearanceRef.current?.contains(event.target as Node)) setAppearanceOpen(false); };
    document.addEventListener('pointerdown', close, true);
    return () => document.removeEventListener('pointerdown', close, true);
  }, [appearanceOpen]);
  const link = async () => { const url = await onRequestLink(); if (url) onAction(`link:${url}`); };
  return <div className={`rich-toolbar ${active ? '' : 'disabled'}`}><span className="rich-label">TEXT</span><button title="Bold" disabled={!active} onClick={() => onAction('bold')}><Bold size={15} /></button><button title="Italic" disabled={!active} onClick={() => onAction('italic')}><Italic size={15} /></button><button title="Underline" disabled={!active} onClick={() => onAction('underline')}><UnderlineIcon size={15} /></button><span className="toolbar-divider" /><select className="font-size-select" aria-label="Text size" title="Text size" disabled={!active} value={fontSize} onChange={(event) => onAction(`size:${event.target.value || 'default'}`)}><option value="">Default · 14</option>{[12, 14, 16, 18, 20, 24, 28, 32, 40, 48].map((size) => <option key={size} value={`${size}px`}>{size}</option>)}</select><label className="text-color-control" title="Text color"><span>Text color</span><input type="color" aria-label="Text color" disabled={!active} value={fontColor} onChange={(event) => onAction(`color:${event.target.value}`)} /></label><button title="Bulleted list" disabled={!active} onClick={() => onAction('list')}><List size={15} /></button><button title="Checkbox list" disabled={!active} onClick={() => onAction('checklist')}><ListChecks size={15} /></button><button title="Add link" disabled={!active} onClick={link}><Link2 size={15} /></button>{appearance.color && <div className="note-appearance" ref={appearanceRef}><button title="Sticky Note appearance" aria-expanded={appearanceOpen} onClick={() => setAppearanceOpen((open) => !open)}><StickyNote size={15} /> Appearance</button>{appearanceOpen && <div className="appearance-menu"><label>Color <input aria-label="Sticky Note color" type="color" value={appearance.color} onChange={(event) => onAppearance({ ...appearance, color: event.target.value })} /></label><label>Opacity <input aria-label="Sticky Note opacity" type="range" min="0" max="100" value={appearance.opacity} onChange={(event) => onAppearance({ ...appearance, opacity: Number(event.target.value) })} /><span>{appearance.opacity}%</span></label></div>}</div>}</div>;
}

function TextBlock({ object, autoFocus, onChange, onHeightChange, onFontSizeChange, onFontColorChange, onNavigatePage, onOpenExternal, onSelect, onBeginEdit, onEndEdit }: { object: CanvasObject; autoFocus: boolean; onChange(doc: unknown): void; onHeightChange(height: number): void; onFontSizeChange(size: string): void; onFontColorChange(color: string): void; onNavigatePage(id: string): void; onOpenExternal(url: string): void; onSelect(): void; onBeginEdit(): void; onEndEdit(): void }) {
  const rightPointerDown = useRef(false);
  const onHeightChangeRef = useRef(onHeightChange);
  onHeightChangeRef.current = onHeightChange;
  const currentFontSize = (editor: { getAttributes(name: string): Record<string, unknown> }) => String(editor.getAttributes('textStyle').fontSize ?? '');
  const currentFontColor = (editor: { getAttributes(name: string): Record<string, unknown> }) => String(editor.getAttributes('textStyle').color ?? '#263550');
  const editor = useEditor({ extensions: [StarterKit, Underline, Link.configure({ openOnClick: false }), TaskList, TaskItem.configure({ nested: true }), TextStyle, FontSize, Color], content: (object.payload as { doc: unknown }).doc as object, onUpdate: ({ editor }) => { onChange(editor.getJSON()); onFontSizeChange(currentFontSize(editor)); onFontColorChange(currentFontColor(editor)); }, onSelectionUpdate: ({ editor }) => { onFontSizeChange(currentFontSize(editor)); onFontColorChange(currentFontColor(editor)); }, editorProps: { attributes: { class: 'rich-content' }, handleClick: (_view, _pos, event) => {
    const link = (event.target as HTMLElement).closest('a[href]') as HTMLAnchorElement | null;
    if (!link) return false;
    const href = link.getAttribute('href') || '';
    if (href.startsWith('whiteboard://page/')) onNavigatePage(href.slice('whiteboard://page/'.length));
    else if (href.startsWith('whiteboard://section/')) onNavigatePage(href.slice('whiteboard://section/'.length));
    else onOpenExternal(href);
    return true;
  } } });
  useEffect(() => {
    if (!editor) return;
    const next = (object.payload as { doc: unknown }).doc;
    if (JSON.stringify(editor.getJSON()) !== JSON.stringify(next)) editor.commands.setContent(next as object, { emitUpdate: false });
  }, [editor, object.payload]);
  useEffect(() => { if (editor && autoFocus) editor.commands.focus('end'); }, [editor, autoFocus]);
  useEffect(() => {
    if (!editor || textAppearance(object).color) return;
    const observer = new ResizeObserver(([entry]) => onHeightChangeRef.current(entry.contentRect.height));
    observer.observe(editor.view.dom);
    return () => observer.disconnect();
  }, [editor, Boolean(textAppearance(object).color)]);
  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<{ id: string; action: string }>).detail;
      if (!editor || detail.id !== object.id) return;
      const { action } = detail;
      if (action === 'bold') editor.chain().focus().toggleBold().run();
      if (action === 'italic') editor.chain().focus().toggleItalic().run();
      if (action === 'underline') editor.chain().focus().toggleUnderline().run();
      if (action === 'size:default') editor.chain().focus().unsetFontSize().run();
      else if (/^size:(12|14|16|18|20|24|28|32|40|48)px$/.test(action)) editor.chain().focus().setFontSize(action.slice(5)).run();
      if (/^color:#[0-9a-f]{6}$/i.test(action)) editor.chain().focus().setColor(action.slice(6)).run();
      if (action === 'list') editor.chain().focus().toggleBulletList().run();
      if (action === 'checklist') editor.chain().focus().toggleTaskList().run();
      if (action.startsWith('link:')) editor.chain().focus().setLink({ href: action.slice(5) }).run();
    };
    document.addEventListener('whiteboard:text-command', handler);
    return () => document.removeEventListener('whiteboard:text-command', handler);
  }, [editor, object.id]);
  return <div className="text-body" onPointerDown={(event) => { event.stopPropagation(); rightPointerDown.current = event.button === 2; if (event.button === 0) onSelect(); }} onContextMenu={() => { setTimeout(() => { rightPointerDown.current = false; }, 0); }} onClick={(event) => { if (!(event.target as HTMLElement).closest('a[href]') && !editor?.isFocused) editor?.commands.focus('end'); }} onFocus={() => { if (!rightPointerDown.current) onSelect(); onBeginEdit(); if (editor) { onFontSizeChange(currentFontSize(editor)); onFontColorChange(currentFontColor(editor)); } }} onBlur={() => { rightPointerDown.current = false; onEndEdit(); }}><EditorContent editor={editor} /></div>;
}

function FileTile({ name }: { name: string }) {
  return <div className="file-tile" title={name}><File size={37} strokeWidth={1.25} aria-hidden="true" /><span>{name}</span></div>;
}

function ImageBlock({ assetId, onLoad, onPreviewFailure }: { assetId: string; onLoad(width: number, height: number): void; onPreviewFailure(): void }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    let active = true; let objectUrl = '';
    window.whiteboard.readAsset(assetId).then((bytes) => { if (!active) return; objectUrl = URL.createObjectURL(new Blob([new Uint8Array(bytes)])); setUrl(objectUrl); }).catch(() => { if (active) onPreviewFailure(); });
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [assetId]);
  return url ? <img className="image-body" src={url} alt="Embedded image" draggable={false} onLoad={(event) => onLoad(event.currentTarget.naturalWidth, event.currentTarget.naturalHeight)} onError={onPreviewFailure} /> : <div className="image-loading">Loading image…</div>;
}

function MediaBlock({ object, asset, onSelect, onMove, onPreviewFailure }: { object: CanvasObject; asset?: Asset; onSelect(): void; onMove(event: React.PointerEvent): void; onPreviewFailure(): void }) {
  const assetId = (object.payload as { assetId: string }).assetId;
  const format = (object.payload as { format: string }).format;
  const mediaMime: Record<string, string> = { mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', ogg: 'audio/ogg', oga: 'audio/ogg', flac: 'audio/flac', aac: 'audio/aac', opus: 'audio/ogg', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', m4v: 'video/mp4', ogv: 'video/ogg' };
  const [url, setUrl] = useState('');
  useEffect(() => {
    let live = true; let objectUrl = '';
    window.whiteboard.readAsset(assetId).then((bytes) => {
      if (!live) return;
      objectUrl = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: asset?.mime_type || mediaMime[format] || '' }));
      setUrl(objectUrl);
    }).catch(() => { if (live) onPreviewFailure(); });
    return () => { live = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [assetId, asset?.mime_type, format]);
  if (!url) return <div className="image-loading">Loading media…</div>;
  return object.type === 'audio' ? <div className="media-body audio-body" onPointerDown={(event) => { event.stopPropagation(); if (event.button === 0) onSelect(); }}><audio src={url} controls preload="metadata" aria-label={asset?.original_name ?? 'Audio attachment'} onError={onPreviewFailure} /><button className="audio-move-handle" type="button" title="Drag audio" aria-label="Drag audio" onPointerDown={onMove} /></div> : <video className="media-body video-body" src={url} controls preload="metadata" aria-label={asset?.original_name ?? 'Video attachment'} onPointerDown={(event) => { event.stopPropagation(); if (event.button === 0) onSelect(); }} onError={onPreviewFailure} />;
}

function ExtensionObject({ object, extensions, interactive, onError }: { object: CanvasObject; extensions: ExtensionInfo[]; interactive: boolean; onError(error: unknown): void }) {
  const payload = object.payload as { extensionId: string; objectType: string; data: unknown };
  const extension = extensions.find((item) => item.enabled && item.manifest.id === payload.extensionId);
  const entry = extension?.manifest.contributes.canvasObjectTypes?.find((item) => item.type === payload.objectType)?.entry;
  if (!extension || !entry) return <div className="extension-placeholder">Extension object unavailable: {payload.objectType}</div>;
  return <ExtensionFrame extension={extension} entry={entry} kind="canvas-object" data={payload.data} interactive={interactive} onError={onError} />;
}
