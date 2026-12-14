import appIcon from "../marketplace/icon.png";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BookOpen, ChevronDown, ChevronRight, Layers3, MoreHorizontal, Plus, Upload, X, Download, FileText, Puzzle, Grid2X2, Check, Search, Settings2, Minus, Maximize2, Minimize2, Copy, PanelRight } from 'lucide-react';
import documentIcon from './assets/material-icons/document.svg';
import pdfIcon from './assets/material-icons/pdf.svg';
import wordIcon from './assets/material-icons/word.svg';
import audioIcon from './assets/material-icons/audio.svg';
import videoIcon from './assets/material-icons/video.svg';
import type { Asset, CanvasObject, CanvasTool, Camera, ExtensionInfo, FolderIcon, MarketplaceEntry, MarketplaceSearch, NodeKind, PaperStyle, PlatformCapabilities, Snapshot, TreeNode, UpdateStatus } from './types';
import Canvas, { type CanvasHandle, type PageSession } from './Canvas';
import MarketplacePanel from './MarketplacePanel';
import DocumentPage from './DocumentPage';
import SearchPanel from './SearchPanel';
import NewTabPage from './NewTabPage';
import SpotifyControls, { SPOTIFY_EXTENSION, SPOTIFY_OPEN_COMMAND, SPOTIFY_PERMISSION } from './SpotifyControls';
import KeybindingsSection from './KeybindingsSection';
import { commandForEvent, DEFAULT_BINDINGS, eventToShortcut, isTypingTarget, readKeybindings, toolForCommand, type KeybindingCommand } from './keybindings';
import { readMousePanButton, type MousePanButton } from './mouseControls';
import type { SearchHit } from './workspaceSearch';
import { readTheme, themeAccent, themeBackground, themes, type ThemeId } from './theme';
import type { FullscreenScope } from './FullscreenControl';
import { darkPaper, mixColor, readableInk } from './pageColor';

const childrenOf = (nodes: TreeNode[], parentId: string | null) => nodes.filter((node) => node.parent_id === parentId).sort((a, b) => a.order_index - b.order_index);
type TreeDrop = { id: string; placement: 'before' | 'after' | 'inside'; parentId: string | null; beforeId: string | null };
type TabDrop = { pane: 0 | 1; targetId: string | null; edge: 'before' | 'after'; split: boolean };
const allowedTreeParent: Record<NodeKind, (NodeKind | null)[]> = { notebook: [null], folder: ['notebook', 'folder', 'section'], section: ['notebook', 'folder', 'section'], page: ['notebook', 'folder', 'section'] };
function treeDropFor(nodes: TreeNode[], sourceId: string, targetId: string, pointerY: number, row: HTMLElement): TreeDrop | null {
  const source = nodes.find((item) => item.id === sourceId);
  const target = nodes.find((item) => item.id === targetId);
  if (!source || !target || source.id === target.id) return null;
  const ratio = (pointerY - row.getBoundingClientRect().top) / row.getBoundingClientRect().height;
  const placement = allowedTreeParent[source.kind].includes(target.kind) && ratio >= 0.25 && ratio <= 0.75 ? 'inside' : ratio < 0.5 ? 'before' : 'after';
  const parentId = placement === 'inside' ? target.id : target.parent_id;
  const parent = nodes.find((item) => item.id === parentId);
  if (!allowedTreeParent[source.kind].includes(parent?.kind ?? null)) return null;
  let cursor = parentId;
  while (cursor) { if (cursor === sourceId) return null; cursor = nodes.find((item) => item.id === cursor)?.parent_id ?? null; }
  const siblings = childrenOf(nodes, parentId);
  const afterId = siblings[siblings.findIndex((item) => item.id === target.id) + 1]?.id ?? null;
  return { id: target.id, placement, parentId, beforeId: placement === 'inside' ? null : placement === 'before' ? target.id : afterId };
}
const firstPageIn = (nodes: TreeNode[], sectionId: string) => childrenOf(nodes, sectionId).find((node) => node.kind === 'page')?.id ?? null;
const isNewTab = (id: string | null): id is string => Boolean(id?.startsWith('new-tab:'));
const paperChoices: { style: PaperStyle; label: string }[] = [{ style: 'blank', label: 'Blank' }, { style: 'dots', label: 'Dots' }, { style: 'grid', label: 'Grid' }, { style: 'lines', label: 'Lines' }, { style: 'a4', label: 'A4 pages' }];
const paperColors = ['#ffffff', '#fffaf0', '#e9f3e9', '#e9f0ff', '#242b36'];
export default function App() {
  const [dialogRequest, setDialogRequest] = useState<{ title: string; message?: string; mode: 'text' | 'confirm'; action: string } | null>(null);
  const [dialogValue, setDialogValue] = useState('');
  const dialogResolver = useRef<((value: string | null) => void) | null>(null);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [platform, setPlatform] = useState<PlatformCapabilities | null>(null);
  const [pageId, setPageId] = useState<string | null>(null);
  const [openTabs, setOpenTabs] = useState<string[]>([]);
  const [rightTabs, setRightTabs] = useState<string[]>([]);
  const [splitPageId, setSplitPageId] = useState<string | null>(null);
  const [activePane, setActivePane] = useState<0 | 1>(0);
  const [activeTool, setActiveTool] = useState<CanvasTool>('text');
  const [keybindings, setKeybindings] = useState(readKeybindings);
  const [mousePanButton, setMousePanButton] = useState(readMousePanButton);
  const [searchMode, setSearchMode] = useState<'tab' | 'notebook'>('tab');
  const [searchFocusToken, setSearchFocusToken] = useState(0);
  const [pendingSearchTarget, setPendingSearchTarget] = useState<SearchHit | null>(null);
  const [maximized, setMaximized] = useState(true);
  const [toolbarHost, setToolbarHost] = useState<HTMLDivElement | null>(null);
  const [tabDrop, setTabDrop] = useState<TabDrop | null>(null);
  const [tabGhost, setTabGhost] = useState<{ id: string; x: number; y: number } | null>(null);
  const [fileDropPane, setFileDropPane] = useState<0 | 1 | null>(null);
  const [treeDrag, setTreeDrag] = useState<{ id: string; target: TreeDrop | null; x: number; y: number } | null>(null);
  const [annotationPages, setAnnotationPages] = useState<Set<string>>(new Set());
  const [pendingAnnotation, setPendingAnnotation] = useState<string | null>(null);
  const [sectionId, setSectionId] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [openTreeMenuId, setOpenTreeMenuId] = useState<string | null>(null);
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const [activePanel, setActivePanel] = useState<'explorer' | 'search' | 'extensions' | 'settings' | null>('explorer');
  const [spotifyOpen, setSpotifyOpen] = useState(false);
  const closeSpotify = useCallback(() => setSpotifyOpen(false), []);
  useEffect(() => { setCreateMenuOpen(false); }, [activePanel]);
  const [theme, setTheme] = useState<ThemeId>(readTheme);
  const [accentColor, setAccentColor] = useState(() => localStorage.getItem('omninote.accentColor') ?? '');
  const [uiColor, setUiColor] = useState(() => localStorage.getItem('omninote.uiColor') ?? '');
  const [defaultPageColor, setDefaultPageColor] = useState(() => {
    const saved = localStorage.getItem('omninote.defaultPageColor') ?? '';
    return /^#[0-9a-f]{6}$/i.test(saved) ? saved : '#ffffff';
  });
  const [extensions, setExtensions] = useState<ExtensionInfo[]>([]);
  const [focusMode, setFocusMode] = useState(false);
  const [focusScope, setFocusScope] = useState<FullscreenScope>('current');
  const [splitRatio, setSplitRatio] = useState(() => Math.min(80, Math.max(20, Number(localStorage.getItem('omninote.splitRatio')) || 50)));
  const [printing, setPrinting] = useState<AbortController | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [paperOpen, setPaperOpen] = useState(false);
  const [insertOpen, setInsertOpen] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useState(() => Math.min(380, Math.max(190, Number(localStorage.getItem('omninote.sidebarWidth')) || 230)));
  const [toast, setToast] = useState('');
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus>({ state: 'unavailable', message: 'Updates are available in installed releases.' });
  const [pageSessions] = useState(() => new Map<string, PageSession>());
  useEffect(() => {
    const open = new Set([...openTabs, ...rightTabs]);
    for (const id of pageSessions.keys()) if (!open.has(id)) pageSessions.delete(id);
  }, [openTabs, rightTabs, pageSessions]);
  const canvasRef = useRef<CanvasHandle>(null);
  const splitCanvasRef = useRef<CanvasHandle>(null);
  const exportRef = useRef<HTMLDivElement>(null);
  const paperRef = useRef<HTMLDivElement>(null);
  const insertRef = useRef<HTMLDivElement>(null);
  const createRef = useRef<HTMLDivElement>(null);
  const tabPointer = useRef<{ id: string; pane: 0 | 1; x: number; y: number } | null>(null);
  const suppressTabClick = useRef(false);
  const treePointer = useRef<{ id: string; x: number; y: number } | null>(null);
  const suppressTreeClick = useRef(false);
  const annotationInFlight = useRef(false);

  const refresh = useCallback(async () => {
    const data = await window.whiteboard.load();
    setSnapshot(data);
    return data;
  }, []);
  const refreshExtensions = useCallback(async () => setExtensions((await window.whiteboard.listExtensions()).filter((item) => item.manifest.id !== 'omninote.contributions')), []);
  const searchMarketplace = useCallback((query: string): Promise<MarketplaceSearch> => window.whiteboard.searchMarketplace(query), []);
  const installMarketplace = useCallback(async (entry: MarketplaceEntry) => {
    await window.whiteboard.installMarketplaceExtension(entry.id, entry.version);
    await refreshExtensions();
  }, [refreshExtensions]);

  useEffect(() => {
    Promise.all([refresh(), refreshExtensions(), window.whiteboard.getPlatformCapabilities()]).then(([data, , capabilities]) => {
      setPlatform(capabilities);
      if (capabilities.mobile) setActivePanel(null);
      const first = data.nodes.find((node) => node.kind === 'page');
      if (first) { setPageId(first.id); setOpenTabs([first.id]); setSectionId(first.parent_id); }
      setExpanded(new Set(data.nodes.filter((node) => node.kind !== 'page').map((node) => node.id)));
    }).catch((error) => setToast(String(error)));
  }, [refresh, refreshExtensions]);

  useEffect(() => {
    const unsubscribe = window.whiteboard.onUpdateStatus(setUpdateStatus);
    window.whiteboard.getUpdateStatus().then(setUpdateStatus).catch(notifyError);
    return unsubscribe;
  }, []);
  useEffect(() => window.whiteboard.onWindowMaximized(setMaximized), []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(''), 4500);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => { localStorage.setItem('omninote.sidebarWidth', String(sidebarWidth)); }, [sidebarWidth]);
  useEffect(() => { localStorage.setItem('omninote.splitRatio', String(splitRatio)); }, [splitRatio]);
  useEffect(() => { localStorage.setItem('omninote.keybindings', JSON.stringify(keybindings)); }, [keybindings]);
  useEffect(() => { localStorage.setItem('omninote.mousePanButton', mousePanButton); }, [mousePanButton]);
  useEffect(() => { localStorage.setItem('omninote.defaultPageColor', defaultPageColor); }, [defaultPageColor]);
  useLayoutEffect(() => { document.documentElement.dataset.theme = theme; localStorage.setItem('omninote.theme', theme); }, [theme]);
  useLayoutEffect(() => {
    const root = document.documentElement;
    const validUiColor = /^#[0-9a-f]{6}$/i.test(uiColor);
    const surface = validUiColor ? mixColor(uiColor, '#ffffff', darkPaper(uiColor) ? 0.11 : 0.55) : theme === 'midnight' ? '#252e39' : theme === 'warm' ? '#fffaf2' : '#ffffff';
    const uiProperties = ['--ui-bg', '--ui-surface', '--ui-rail', '--ui-input', '--ui-line', '--ui-text', '--ui-muted', '--ui-hover'];
    if (validUiColor) {
      const dark = darkPaper(uiColor);
      const toward = dark ? '#ffffff' : '#000000';
      root.style.setProperty('--ui-bg', uiColor);
      root.style.setProperty('--ui-surface', surface);
      root.style.setProperty('--ui-rail', mixColor(uiColor, toward, dark ? 0.05 : 0.04));
      root.style.setProperty('--ui-input', surface);
      root.style.setProperty('--ui-line', mixColor(uiColor, toward, dark ? 0.25 : 0.14));
      root.style.setProperty('--ui-text', dark ? '#f5f7fa' : '#182334');
      root.style.setProperty('--ui-muted', dark ? '#b9c8d8' : '#596778');
      root.style.setProperty('--ui-hover', mixColor(uiColor, toward, dark ? 0.18 : 0.07));
      root.style.colorScheme = dark ? 'dark' : 'light';
      localStorage.setItem('omninote.uiColor', uiColor);
    } else {
      for (const property of uiProperties) root.style.removeProperty(property);
      root.style.removeProperty('color-scheme');
      localStorage.removeItem('omninote.uiColor');
    }
    const validAccentColor = /^#[0-9a-f]{6}$/i.test(accentColor);
    if (validAccentColor || validUiColor) {
      const readable = readableInk(validAccentColor ? accentColor : themeAccent[theme], surface);
      root.style.setProperty('--ui-accent', readable);
      root.style.setProperty('--ui-accent-fill', readable);
      root.style.setProperty('--ui-accent-text', darkPaper(readable) ? '#ffffff' : '#182334');
      root.style.setProperty('--ui-selected', `color-mix(in srgb, ${readable} 14%, var(--ui-surface))`);
    } else {
      for (const property of ['--ui-accent', '--ui-accent-fill', '--ui-accent-text', '--ui-selected']) root.style.removeProperty(property);
    }
    if (validAccentColor) localStorage.setItem('omninote.accentColor', accentColor);
    else localStorage.removeItem('omninote.accentColor');
  }, [accentColor, uiColor, theme]);

  useEffect(() => {
    const closeMenus = (event: PointerEvent) => {
      if (!exportRef.current?.contains(event.target as Node)) setExportOpen(false);
      if (!paperRef.current?.contains(event.target as Node)) setPaperOpen(false);
      if (!insertRef.current?.contains(event.target as Node)) setInsertOpen(false);
      if (!createRef.current?.contains(event.target as Node)) setCreateMenuOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setExportOpen(false); setPaperOpen(false); setInsertOpen(false); setCreateMenuOpen(false); }
    };
    document.addEventListener('pointerdown', closeMenus, true);
    document.addEventListener('keydown', closeOnEscape);
    return () => { document.removeEventListener('pointerdown', closeMenus, true); document.removeEventListener('keydown', closeOnEscape); };
  }, []);

  useEffect(() => {
    const closeMenu = (event: PointerEvent) => {
      if (!(event.target as HTMLElement).closest('.tree-menu, .tree-more')) setOpenTreeMenuId(null);
    };
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpenTreeMenuId(null); };
    document.addEventListener('pointerdown', closeMenu, true);
    document.addEventListener('keydown', closeOnEscape);
    return () => { document.removeEventListener('pointerdown', closeMenu, true); document.removeEventListener('keydown', closeOnEscape); };
  }, []);

  useEffect(() => { if (activePanel !== 'explorer') setOpenTreeMenuId(null); }, [activePanel]);

  useEffect(() => {
    if (!pendingAnnotation || !snapshot || annotationInFlight.current) return;
    const assetId = snapshot.documentPages.find((item) => item.page_id === pendingAnnotation)?.asset_id;
    const asset = snapshot.assets.find((item) => item.id === assetId);
    const editor = pageId === pendingAnnotation ? canvasRef.current : splitPageId === pendingAnnotation ? splitCanvasRef.current : null;
    if (!asset || !editor) return;
    annotationInFlight.current = true;
    editor.insertAsset(asset, 'printout', { x: 16, y: 16 }).then(() => setPendingAnnotation(null)).catch(notifyError).finally(() => { annotationInFlight.current = false; });
  }, [pendingAnnotation, snapshot, pageId, splitPageId]);

  useEffect(() => {
    const destinationFor = (event: PointerEvent): TabDrop | null => {
      const target = document.elementFromPoint(event.clientX, event.clientY);
      const editor = target?.closest<HTMLElement>('.editor-area');
      if (!editor) return null;
      const tabStrip = target?.closest<HTMLElement>('.page-tabs');
      const tabPane = tabStrip?.dataset.pane;
      if (tabPane === '0' || tabPane === '1') {
        const tab = target?.closest<HTMLElement>('.page-tab');
        const edge = tab && event.clientX < tab.getBoundingClientRect().left + tab.clientWidth / 2 ? 'before' : 'after';
        return { pane: Number(tabPane) as 0 | 1, targetId: tab?.dataset.pageId ?? null, edge, split: false };
      }
      if (!rightTabs.length && event.clientX > editor.getBoundingClientRect().left + editor.clientWidth * 0.55) return { pane: 1, targetId: null, edge: 'after', split: true };
      const pane = target?.closest<HTMLElement>('[data-pane]')?.dataset.pane;
      return pane === '0' || pane === '1' ? { pane: Number(pane) as 0 | 1, targetId: null, edge: 'after', split: false } : null;
    };
    const previewTabMove = (event: PointerEvent) => {
      const source = tabPointer.current;
      if (source && Math.hypot(event.clientX - source.x, event.clientY - source.y) >= 8) {
        setTabDrop(destinationFor(event));
        setTabGhost({ id: source.id, x: event.clientX, y: event.clientY });
      }
    };
    const finishTabMove = (event: PointerEvent) => {
      const source = tabPointer.current;
      tabPointer.current = null;
      setTabDrop(null);
      setTabGhost(null);
      if (!source || Math.hypot(event.clientX - source.x, event.clientY - source.y) < 8) return;
      suppressTabClick.current = true;
      window.setTimeout(() => { suppressTabClick.current = false; }, 0);
      const destination = destinationFor(event);
      if (destination === null) return;
      if (source.pane === destination.pane && destination.targetId === source.id) return;
      const sourceTabs = source.pane === 0 ? openTabs : rightTabs;
      const destTabs = destination.pane === 0 ? openTabs : rightTabs;
      const nextSource = sourceTabs.filter((id) => id !== source.id);
      const nextDest = destination.pane === source.pane ? nextSource : [...destTabs];
      const position = destination.targetId ? nextDest.indexOf(destination.targetId) : -1;
      nextDest.splice(position < 0 ? nextDest.length : position + (destination.edge === 'after' ? 1 : 0), 0, source.id);
      if (source.pane === destination.pane) destination.pane === 0 ? setOpenTabs(nextDest) : setRightTabs(nextDest);
      else { source.pane === 0 ? setOpenTabs(nextSource) : setRightTabs(nextSource); destination.pane === 0 ? setOpenTabs(nextDest) : setRightTabs(nextDest); }
      if (source.pane === 0 && destination.pane === 1) setPageId(nextSource.includes(pageId ?? '') ? pageId : nextSource[0] ?? null);
      if (source.pane === 1 && destination.pane === 0) setSplitPageId(nextSource.includes(splitPageId ?? '') ? splitPageId : nextSource[0] ?? null);
      if (destination.pane === 0) setPageId(source.id); else setSplitPageId(source.id);
      setActivePane(destination.pane);
    };
    document.addEventListener('pointermove', previewTabMove);
    document.addEventListener('pointerup', finishTabMove);
    return () => { document.removeEventListener('pointermove', previewTabMove); document.removeEventListener('pointerup', finishTabMove); };
  }, [openTabs, rightTabs, pageId, splitPageId]);

  async function toggleFocus(scope: FullscreenScope = 'current') {
    try {
      const next = !focusMode;
      await window.whiteboard.setFullScreen(next);
      if (next) setFocusScope(scope);
      setFocusMode(next);
      setPaperOpen(false);
      setExportOpen(false);
    } catch (error) { notifyError(error); }
  }

  useEffect(() => {
    if (!focusMode) return;
    const exitOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !(event.target as HTMLElement).closest('.ProseMirror, input, textarea, select')) {
        window.whiteboard.setFullScreen(false).then(() => setFocusMode(false)).catch(notifyError);
      }
    };
    document.addEventListener('keydown', exitOnEscape);
    return () => document.removeEventListener('keydown', exitOnEscape);
  }, [focusMode]);

  function resizeSidebar(event: React.PointerEvent<HTMLDivElement>) {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = sidebarWidth;
    const onMove = (move: PointerEvent) => setSidebarWidth(Math.min(380, Math.max(190, startWidth + move.clientX - startX)));
    const onEnd = () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onEnd); };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd, { once: true });
  }


  const nodes = snapshot?.nodes ?? [];
  const childrenByParent = useMemo(() => {
    const groups = new Map<string | null, TreeNode[]>();
    for (const node of nodes) {
      const children = groups.get(node.parent_id) ?? [];
      children.push(node);
      groups.set(node.parent_id, children);
    }
    for (const children of groups.values()) children.sort((a, b) => a.order_index - b.order_index);
    return groups;
  }, [nodes]);
  const documentIcons = useMemo(() => {
    const icons = new Map<string, string>();
    const assets = new Map(snapshot?.assets.map((asset) => [asset.id, asset.original_name.toLowerCase()]) ?? []);
    for (const item of snapshot?.documentPages ?? []) {
      const name = assets.get(item.asset_id) ?? '';
      icons.set(item.page_id, name.endsWith('.pdf') ? pdfIcon : /\.docx?$/.test(name) ? wordIcon : /\.(mp3|m4a|wav|ogg|flac)$/.test(name) ? audioIcon : /\.(mp4|webm|mov|mkv)$/.test(name) ? videoIcon : documentIcon);
    }
    return icons;
  }, [snapshot?.assets, snapshot?.documentPages]);
  const activePageId = activePane === 1 && splitPageId ? splitPageId : pageId;
  const page = nodes.find((node) => node.id === activePageId && node.kind === 'page') ?? null;
  const section = nodes.find((node) => node.id === sectionId && node.kind !== 'page') ?? null;

  useEffect(() => {
    const targetFor = (event: PointerEvent): TreeDrop | null => {
      const row = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('.tree-item[data-node-id]');
      return row && treePointer.current ? treeDropFor(nodes, treePointer.current.id, row.dataset.nodeId!, event.clientY, row) : null;
    };
    const onMove = (event: PointerEvent) => {
      const source = treePointer.current;
      if (source && Math.hypot(event.clientX - source.x, event.clientY - source.y) >= 6) setTreeDrag({ id: source.id, target: targetFor(event), x: event.clientX, y: event.clientY });
    };
    const onEnd = (event: PointerEvent) => {
      const source = treePointer.current;
      const target = targetFor(event);
      treePointer.current = null;
      setTreeDrag(null);
      if (!source || Math.hypot(event.clientX - source.x, event.clientY - source.y) < 6) return;
      suppressTreeClick.current = true;
      window.setTimeout(() => { suppressTreeClick.current = false; }, 0);
      if (target) {
        if (target.placement === 'inside' && target.parentId) setExpanded((before) => new Set([...before, target.parentId!]));
        void moveNode(source.id, target.parentId, target.beforeId);
      }
    };
    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', onEnd);
    return () => { document.removeEventListener('pointermove', onMove); document.removeEventListener('pointerup', onEnd); };
  }, [nodes]);

  const notifyError = (error: unknown) => setToast(error instanceof Error ? error.message : String(error));

  function ask(title: string, value: string, action: string, mode: 'text' | 'confirm' = 'text', message?: string): Promise<string | null> {
    return new Promise((resolve) => {
      dialogResolver.current = resolve;
      setDialogValue(value);
      setDialogRequest({ title, mode, action, message });
    });
  }
  function finishDialog(value: string | null) {
    dialogResolver.current?.(value);
    dialogResolver.current = null;
    setDialogRequest(null);
  }

  async function createNode(kind: NodeKind, parentId: string | null) {
    const defaults: Record<NodeKind, string> = { notebook: 'New notebook', folder: 'New folder', section: 'New folder', page: 'Untitled page' };
    const title = await ask(`Create ${kind === 'section' ? 'folder' : kind}`, defaults[kind], 'Create');
    if (title === null) return;
    try {
      const nodeId = await window.whiteboard.createNode(parentId, kind, title);
      if (kind === 'page' && defaultPageColor !== '#ffffff') {
        try { await window.whiteboard.setPageColor(nodeId, defaultPageColor); }
        catch (error) { notifyError(error); }
      }
      const data = await refresh();
      if (kind === 'page') { openPage(nodeId, parentId); }
      if (kind === 'section') { setSectionId(nodeId); openPage(firstPageIn(data.nodes, nodeId), nodeId); }
      if (parentId) setExpanded((before) => new Set([...before, parentId]));
      if (kind === 'notebook') setExpanded((before) => new Set([...before, nodeId]));
      if (!data.nodes.length) { setPageId(null); setOpenTabs([]); setRightTabs([]); setSplitPageId(null); }
    } catch (error) { notifyError(error); }
  }

  async function renameNode(node: TreeNode) {
    const title = await ask(`Rename ${node.kind === 'section' ? 'folder' : node.kind}`, node.title, 'Rename');
    if (title === null || title === node.title) return;
    try { await window.whiteboard.renameNode(node.id, title); await refresh(); }
    catch (error) { notifyError(error); }
  }

  async function setFolderAppearance(node: TreeNode, icon: FolderIcon, color: string) {
    try { await window.whiteboard.setFolderAppearance(node.id, icon, color); await refresh(); }
    catch (error) { notifyError(error); }
  }

  async function deleteNode(node: TreeNode) {
    if (!(await ask(`Delete ${node.kind}`, '', 'Delete', 'confirm', `Delete “${node.title}” and everything inside it?`))) return;
    try {
      await window.whiteboard.deleteNode(node.id);
      const data = await refresh();
      setOpenTabs((before) => before.filter((id) => data.nodes.some((item) => item.id === id)));
      setRightTabs((before) => before.filter((id) => data.nodes.some((item) => item.id === id)));
      if (splitPageId && !data.nodes.some((item) => item.id === splitPageId)) { setSplitPageId(rightTabs.find((id) => id !== splitPageId && data.nodes.some((item) => item.id === id)) ?? null); setActivePane(0); }
      if (!data.nodes.some((item) => item.id === pageId)) {
        const first = data.nodes.find((item) => item.kind === 'page');
        setPageId(first?.id ?? null);
        if (first) setOpenTabs((before) => before.includes(first.id) ? before : [...before, first.id]);
        setSectionId(first?.parent_id ?? null);
      }
    } catch (error) { notifyError(error); }
  }

  async function moveNode(nodeId: string, parentId: string | null, beforeId?: string | null) {
    try {
      await window.whiteboard.moveNode(nodeId, parentId, beforeId);
      if (nodeId === activePageId) setSectionId(parentId);
      await refresh();
    }
    catch (error) { notifyError(error); }
  }

  async function importFilesToSection(files: File[], targetSectionId: string, pane: 0 | 1 = activePane) {
    const importedIds: string[] = [];
    try {
      const oversized = files.find((file) => file.size > 100 * 1024 * 1024);
      if (oversized) throw new Error(`${oversized.name} exceeds the 100 MB file limit`);
      for (const file of files) {
        const asset = await window.whiteboard.importAsset(file.name, file.type, new Uint8Array(await file.arrayBuffer()));
        importedIds.push(await window.whiteboard.createDocumentPage(targetSectionId, asset.id));
      }
    } catch (error) { notifyError(error); }
    if (!importedIds.length) return;
    await refresh();
    setExpanded((before) => new Set([...before, targetSectionId]));
    const destination = pane === 1 && rightTabs.length ? 1 : 0;
    if (destination === 1) {
      setRightTabs((before) => [...before, ...importedIds.filter((id) => !before.includes(id))]);
      setSplitPageId(importedIds.at(-1)!);
    } else {
      setOpenTabs((before) => [...before, ...importedIds.filter((id) => !before.includes(id))]);
      setPageId(importedIds.at(-1)!);
    }
    setActivePane(destination);
    setSectionId(targetSectionId);
  }

  function paneAtDrop(event: React.DragEvent): 0 | 1 {
    const target = (event.target as HTMLElement).closest<HTMLElement>('.editor-pane[data-pane], .page-tabs[data-pane]');
    return target?.dataset.pane === '1' && rightTabs.length ? 1 : target?.dataset.pane === '0' ? 0 : activePane;
  }

  async function openDroppedFiles(files: File[], pane: 0 | 1) {
    const activeId = pane === 1 ? splitPageId : pageId;
    const parentId = nodes.find((node) => node.id === activeId)?.parent_id ?? sectionId;
    const parent = nodes.find((node) => node.id === parentId && node.kind !== 'page');
    const notebookId = nodes.find((node) => node.kind === 'notebook')?.id;
    const destination = parent?.id ?? notebookId ?? await window.whiteboard.createNode(null, 'notebook', 'My Notebook');
    await importFilesToSection(files, destination, pane);
  }

  function pickDocumentsForSection(targetSectionId: string) {
    const picker = document.createElement('input');
    picker.type = 'file';
    picker.multiple = true;
    picker.onchange = () => { if (picker.files?.length) void importFilesToSection(Array.from(picker.files), targetSectionId); };
    picker.click();
  }

  function openPage(targetId: string | null, parentId: string | null) {
    if (!targetId) { setSectionId(parentId); return; }
    if (isNewTab(activePageId)) {
      const existing = openTabs.includes(targetId) || rightTabs.includes(targetId);
      if (existing) {
        closeTab(activePageId!, activePane);
      } else {
        const updateTabs = activePane === 1 ? setRightTabs : setOpenTabs;
        updateTabs((before) => before.map((id) => id === activePageId ? targetId : id));
        activePane === 1 ? setSplitPageId(targetId) : setPageId(targetId);
        setSectionId(parentId);
        return;
      }
    }
    if (targetId && targetId === pageId) setActivePane(0);
    else if (targetId && openTabs.includes(targetId)) { setPageId(targetId); setActivePane(0); }
    else if (targetId && rightTabs.includes(targetId)) { setSplitPageId(targetId); setActivePane(1); }
    else if (activePane === 1 && rightTabs.length && targetId) { setRightTabs((before) => [...before, targetId]); setSplitPageId(targetId); }
    else { if (targetId) setOpenTabs((before) => [...before, targetId]); setPageId(targetId); }
    setSectionId(parentId);
  }

  function newTab() {
    const id = `new-tab:${crypto.randomUUID()}`;
    if (activePane === 1 && rightTabs.length) { setRightTabs((before) => [...before, id]); setSplitPageId(id); }
    else { setOpenTabs((before) => [...before, id]); setPageId(id); setActivePane(0); }
  }

  function openSearch(mode: 'tab' | 'notebook') {
    setSearchMode(mode);
    void (activePane === 1 ? splitCanvasRef.current : canvasRef.current)?.flushPendingSave().catch(notifyError);
    setSearchFocusToken((value) => value + 1);
    setActivePanel('search');
  }

  function openSearchHit(hit: SearchHit) {
    if (hit.pageId !== activePageId) openPage(hit.pageId, nodes.find((node) => node.id === hit.pageId)?.parent_id ?? null);
    setPendingSearchTarget(hit.objectId || hit.inkBounds ? { ...hit } : null);
  }

  function closeTab(targetId: string, pane: 0 | 1) {
    const remaining = (pane === 0 ? openTabs : rightTabs).filter((id) => id !== targetId);
    if (pane === 0) { setOpenTabs(remaining); if (pageId === targetId) setPageId(remaining.at(-1) ?? null); }
    else { setRightTabs(remaining); if (splitPageId === targetId) setSplitPageId(remaining.at(-1) ?? null); if (!remaining.length) setActivePane(0); }
  }

  function splitTab(targetId: string) {
    if (rightTabs.includes(targetId)) { setSplitPageId(targetId); setActivePane(1); return; }
    const remaining = openTabs.filter((id) => id !== targetId);
    setOpenTabs(remaining);
    setRightTabs((before) => [...before, targetId]);
    setSplitPageId(targetId);
    if (pageId === targetId) setPageId(remaining.at(-1) ?? null);
    setActivePane(1);
  }

  function navigatePage(targetId: string) {
    const target = nodes.find((node) => node.id === targetId && node.kind === 'page');
    if (target) openPage(target.id, target.parent_id);
    const targetSection = nodes.find((node) => node.id === targetId && node.kind === 'section');
    if (targetSection) openPage(firstPageIn(nodes, targetSection.id), targetSection.id);
  }

  useEffect(() => {
    if (!pendingSearchTarget || activePageId !== pendingSearchTarget.pageId) return;
    const frame = requestAnimationFrame(() => {
      const canvas = activePane === 1 ? splitCanvasRef.current : canvasRef.current;
      const { inkBounds, objectId } = pendingSearchTarget;
      const focused = inkBounds ? canvas?.focusInk(inkBounds) : objectId && canvas?.focusObject(objectId);
      if (focused) setPendingSearchTarget(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [pendingSearchTarget, activePageId, activePane]);

  useEffect(() => {
    const onShortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || dialogRequest) return;
      if ((event.target as Element | null)?.closest?.('[data-shortcut-capture]')) return;
      const canvas = activePane === 1 ? splitCanvasRef.current : canvasRef.current;
      const key = event.key.toLowerCase();
      if (canvas && (event.ctrlKey || event.metaKey) && !event.altKey && (key === 'z' || key === 'y' && !event.shiftKey)) {
        // Text editors and native input fields own their own undo stacks.
        if (isTypingTarget(event.target) && !(event.target as HTMLElement).matches('input[type=range], input[type=color]')) return;
        event.preventDefault();
        event.stopPropagation();
        if (key === 'y' || event.shiftKey) canvas.redo();
        else canvas.undo();
        return;
      }
      if (event.repeat) return;
      const command = commandForEvent(event, keybindings);
      if (canvas && !command && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'p' && !event.altKey && !event.shiftKey) {
        event.preventDefault(); void printPage(); return;
      }
      if (command !== 'search.tab' && command !== 'search.notebook' && isTypingTarget(event.target)) return;
      if (!command) {
        if (canvas && keybindings['edit.paste'] !== 'Mod+V' && eventToShortcut(event) === 'Mod+V') {
          event.preventDefault(); event.stopPropagation();
        }
        return;
      }
      const tool = toolForCommand(command);
      if (tool) {
        if ((event.target as Element | null)?.closest?.('button, a, summary, [role="tab"], [role="treeitem"], [role="menuitem"]')) return;
        setActiveTool(tool);
      } else if (command === 'tab.open') newTab();
      else if (command === 'tab.close') { if (activePageId) closeTab(activePageId, activePane); }
      else if (command === 'page.new') {
        const parent = page?.parent_id ?? sectionId ?? nodes.find((node) => node.kind === 'notebook')?.id ?? null;
        if (parent) void createNode('page', parent);
        else void createNode('notebook', null);
      }
      else if (command === 'search.tab') openSearch('tab');
      else if (command === 'search.notebook') openSearch('notebook');
      else if (command === 'edit.selectAll') { if (!canvas) return; canvas.selectAll(); }
      else if (command === 'edit.copy') { if (!canvas?.copySelection()) return; }
      else if (command === 'edit.paste') { if (!canvas) return; void canvas.pasteClipboard(); }
      event.preventDefault();
      event.stopPropagation();
    };
    document.addEventListener('keydown', onShortcut, true);
    return () => document.removeEventListener('keydown', onShortcut, true);
  }, [keybindings, activePageId, activePane, page?.parent_id, sectionId, nodes, dialogRequest, openTabs, rightTabs, printing]);

  function updatePage(pageIdValue: string, objects: CanvasObject[], camera: Camera) {
    setSnapshot((previous) => previous ? {
      ...previous,
      objects: [...previous.objects.filter((object) => object.page_id !== pageIdValue), ...objects],
      pages: previous.pages.map((row) => row.id === pageIdValue ? { ...row, camera_x: camera.x, camera_y: camera.y, camera_zoom: camera.zoom } : row),
    } : previous);
  }

  function updateCamera(pageIdValue: string, camera: Camera) {
    setSnapshot((previous) => previous ? {
      ...previous,
      pages: previous.pages.map((row) => row.id === pageIdValue ? { ...row, camera_x: camera.x, camera_y: camera.y, camera_zoom: camera.zoom } : row),
    } : previous);
  }

  async function printPage() {
    const canvas = activePane === 1 ? splitCanvasRef.current : canvasRef.current;
    if (!canvas || printing) return;
    const controller = new AbortController();
    setExportOpen(false);
    setPrinting(controller);
    try { await canvas.print(controller.signal); }
    catch (error) { if (!controller.signal.aborted) notifyError(error); }
    finally { setPrinting(null); }
  }

  async function changePaper(style: PaperStyle) {
    if (!activePageId) return;
    setPaperOpen(false);
    try {
      await window.whiteboard.setPageStyle(activePageId, style);
      setSnapshot((previous) => previous ? { ...previous, pages: previous.pages.map((row) => row.id === activePageId ? { ...row, paper_style: style } : row) } : previous);
    } catch (error) { notifyError(error); }
  }

  async function changePaperColor(color: string) {
    if (!/^#[0-9a-f]{6}$/i.test(color)) return;
    if (!page || snapshot?.documentPages.some((item) => item.page_id === page.id)) { setDefaultPageColor(color); return; }
    try {
      await window.whiteboard.setPageColor(page.id, color);
      setDefaultPageColor(color);
      setSnapshot((previous) => previous ? { ...previous, pages: previous.pages.map((row) => row.id === page.id ? { ...row, paper_color: color } : row) } : previous);
    } catch (error) { notifyError(error); }
  }

  async function insertFiles(presentation: 'block' | 'printout' = 'block') {
    setInsertOpen(false);
    try {
      const assets = await window.whiteboard.pickAssets();
      for (const asset of assets) { await (activePane === 1 ? splitCanvasRef.current : canvasRef.current)?.insertAsset(asset, presentation); await importedAsset(asset); }
    } catch (error) { notifyError(error); }
  }

  async function importedAsset(asset: Asset) {
    await refresh();
    const extension = asset.original_name.split('.').pop()?.toLowerCase() ?? '';
    for (const item of extensions.filter((entry) => entry.enabled && entry.grantedPermissions.includes('asset.read'))) {
      for (const importer of item.manifest.contributes.importers ?? []) {
        if (importer.extensions.includes(extension)) await runExtension(importer.command, { asset: { id: asset.id, name: asset.original_name, mimeType: asset.mime_type }, bytes: await window.whiteboard.readAsset(asset.id) });
      }
    }
  }

  async function runExtension(commandId: string, context?: unknown): Promise<boolean> {
    const extension = extensions.find((item) => item.enabled
      && (commandId !== SPOTIFY_OPEN_COMMAND || item.manifest.id === SPOTIFY_EXTENSION)
      && item.manifest.contributes.commands?.some((command) => command.id === commandId));
    if (!extension) return false;
    try {
      const source = await window.whiteboard.extensionSource(extension.manifest.id);
      const blobUrl = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
      let worker: Worker;
      try { worker = new Worker(blobUrl); }
      catch (error) { URL.revokeObjectURL(blobUrl); throw error; }
      const requestId = crypto.randomUUID();
      return await new Promise<boolean>((resolve) => {
        const finish = (success: boolean) => { clearTimeout(timer); worker.terminate(); URL.revokeObjectURL(blobUrl); resolve(success); };
        const timer = setTimeout(() => { notifyError('Extension timed out'); finish(false); }, 5000);
        worker.onmessage = async (event: MessageEvent) => {
          const message = event.data;
          if (message?.requestId !== requestId) return;
          try {
            if (message.type === 'spotify.open' && commandId === SPOTIFY_OPEN_COMMAND && platform?.spotifyPlayback
              && extension.manifest.id === SPOTIFY_EXTENSION && extension.grantedPermissions.includes(SPOTIFY_PERMISSION)) {
              setSpotifyOpen(true);
              finish(true);
              return;
            }
            if (message.type === 'canvas.insertText' && extension.grantedPermissions.includes('canvas.write') && typeof message.text === 'string') (activePane === 1 ? splitCanvasRef.current : canvasRef.current)?.insertText(message.text.slice(0, 10000));
            else if (message.type === 'canvas.insertObject' && extension.grantedPermissions.includes('canvas.write') && extension.manifest.contributes.canvasObjectTypes?.some((entry) => entry.type === message.objectType)) (activePane === 1 ? splitCanvasRef.current : canvasRef.current)?.insertExtensionObject(extension.manifest.id, message.objectType, message.data);
            else if (message.type === 'export.writeFile' && extension.grantedPermissions.includes('export.write') && typeof message.name === 'string') await window.whiteboard.saveExtensionExport(message.name, new Uint8Array(message.bytes));
            else throw new Error('Extension requested an undeclared capability');
            setToast(`${extension.manifest.name} ran`);
            finish(true);
          } catch (error) { notifyError(error); finish(false); }
        };
        worker.onerror = (error) => { notifyError(error.message); finish(false); };
        worker.postMessage({ type: 'invoke', command: commandId, requestId, apiVersion: '1.0.0', settings: extension.settings, context });
      });
    } catch (error) { notifyError(error); return false; }
  }

  async function toggleExtension(item: ExtensionInfo, enabled: boolean) {
    try {
      if (enabled && item.manifest.permissions.length) {
        const permissionMessage = item.manifest.id === SPOTIFY_EXTENSION
          ? 'Allow omniNote to show the current track and control Spotify playback?'
          : `Grant: ${item.manifest.permissions.join(', ')}?`;
        const approved = await ask(`Enable ${item.manifest.name}`, '', 'Enable', 'confirm', permissionMessage);
        if (!approved) return;
      }
      await window.whiteboard.enableExtension(item.manifest.id, enabled, enabled ? item.manifest.permissions : []);
      if (item.manifest.id === SPOTIFY_EXTENSION && !enabled) closeSpotify();
      await refreshExtensions();
    } catch (error) { notifyError(error); }
  }

  async function promptUpdate() {
    try { setUpdateStatus(await window.whiteboard.promptToInstallUpdate()); }
    catch (error) { notifyError(error); }
  }

  async function checkUpdates() {
    try { setUpdateStatus(await window.whiteboard.checkForUpdates()); }
    catch (error) { notifyError(error); }
  }

  if (!snapshot || !platform) return <div className="loading-screen"><BookOpen size={38} /><strong>Opening your workspace…</strong></div>;
  const spotifyEnabled = platform.spotifyPlayback && extensions.some((item) => item.manifest.id === SPOTIFY_EXTENSION
    && item.enabled && item.grantedPermissions.includes(SPOTIFY_PERMISSION));
  const paperStyle = snapshot.pages.find((row) => row.id === activePageId)?.paper_style ?? 'blank';
  const paperColor = activePageId && !snapshot.documentPages.some((item) => item.page_id === activePageId) ? snapshot.pages.find((row) => row.id === activePageId)?.paper_color ?? defaultPageColor : defaultPageColor;
  const toolbarActions = <>
    {activePageId && snapshot.documentPages.some((item) => item.page_id === activePageId) && annotationPages.has(activePageId) && <button className="header-button" onClick={() => setAnnotationPages((before) => { const next = new Set(before); next.delete(activePageId); return next; })}>View document</button>}
    <div className="export-control" ref={exportRef}><button className="header-button" aria-expanded={exportOpen} onClick={() => setExportOpen((open) => !open)}><Download size={15} /> Export <ChevronDown size={13} /></button>{exportOpen && <div className="export-menu"><button disabled={!page || Boolean(printing)} onClick={printPage}>Print / Save as PDF</button><button onClick={() => { setExportOpen(false); Promise.resolve((activePane === 1 ? splitCanvasRef.current : canvasRef.current)?.flushPendingSave()).then(() => window.whiteboard.exportWorkspace()).catch(notifyError); }}>Workspace backup ZIP</button>{extensions.filter((item) => item.enabled).flatMap((item) => item.manifest.contributes.exporters ?? []).map((entry) => <button key={entry.command} onClick={() => { setExportOpen(false); runExtension(entry.command); }}>{entry.id}</button>)}</div>}</div>
    <div className="paper-control" ref={paperRef}><button className="paper-button" aria-expanded={paperOpen} onClick={() => setPaperOpen((open) => !open)}><Grid2X2 size={15} /> Paper <ChevronDown size={13} /></button>{paperOpen && <div className="paper-menu">{paperChoices.map((choice) => <button key={choice.style} className={paperStyle === choice.style ? 'selected' : ''} onClick={() => changePaper(choice.style)}>{choice.label}{paperStyle === choice.style && <Check size={14} />}</button>)}</div>}</div>
    <div className="insert-control" ref={insertRef}><button className="header-button" aria-expanded={insertOpen} onClick={() => setInsertOpen((open) => !open)}><Upload size={15} /> Insert file <ChevronDown size={12} /></button>{insertOpen && <div className="insert-menu"><button onClick={() => insertFiles('block')}>As embedded block</button><button onClick={() => insertFiles('printout')}>As page printout <small>PDF or DOCX</small></button></div>}</div>
  </>;
  const renderPane = (id: string | null, pane: 0 | 1) => {
    const panePage = nodes.find((node) => node.id === id && node.kind === 'page');
    const documentAssetId = snapshot.documentPages.find((item) => item.page_id === id)?.asset_id;
    const documentAsset = snapshot.assets.find((item) => item.id === documentAssetId);
    return <div className={`editor-pane ${activePane === pane ? 'active' : ''} ${fileDropPane === pane ? 'file-drop-target' : ''} ${tabGhost && tabDrop?.pane === pane && !tabDrop.targetId && !tabDrop.split ? 'drop-pane' : ''}`} data-pane={pane} onPointerDownCapture={() => { setActivePane(pane); if (panePage) setSectionId(panePage.parent_id); }}>
      {isNewTab(id) ? <NewTabPage snapshot={snapshot} onOpen={openPage} onCreate={() => { const parent = sectionId ?? nodes.find((node) => node.kind === 'notebook')?.id ?? null; if (parent) void createNode('page', parent); else void createNode('notebook', null); }} /> : panePage && documentAsset && !annotationPages.has(panePage.id) ? <DocumentPage key={`${pane}:${panePage.id}`} pageId={panePage.id} asset={documentAsset} extensions={extensions} toolbarTarget={activePane === pane ? toolbarHost : null} splitView={rightTabs.length > 0} onToggleFocus={toggleFocus} onAnnotate={() => { setActivePane(pane); setAnnotationPages((before) => new Set([...before, panePage.id])); if (!snapshot.objects.some((object) => object.page_id === panePage.id && object.type === 'document')) setPendingAnnotation(panePage.id); }} onError={notifyError} /> : panePage ? <Canvas pageSessions={pageSessions} inkRecognition={Boolean(platform.inkSearch)} key={`${pane}:${panePage.id}`} ref={pane === 0 ? canvasRef : splitCanvasRef} page={panePage} row={snapshot.pages.find((row) => row.id === panePage.id)!} initialObjects={snapshot.objects.filter((object) => object.page_id === panePage.id)} assets={snapshot.assets} nodes={nodes} extensions={extensions} tool={activeTool} mousePanButton={mousePanButton} onToolChange={setActiveTool} toolbarActions={activePane === pane ? toolbarActions : undefined} toolbarPortalTarget={toolbarHost} showToolbar={activePane === pane} focusMode={focusMode} splitView={rightTabs.length > 0} onToggleFocus={toggleFocus} onObjectsChange={updatePage} onCameraChange={updateCamera} onNavigatePage={navigatePage} onError={notifyError} onAssetImported={importedAsset} onRunExtension={runExtension} onRequestLink={() => ask('Add web link', 'https://', 'Add link')} /> : <div className="no-page"><Layers3 size={30} /><h2>Open a page</h2><p>Choose one from Explorer or the tabs.</p></div>}
    </div>;
  };
  const renderTabStrip = (pane: 0 | 1) => {
    const ids = pane === 0 ? openTabs : rightTabs;
    const selectedId = pane === 0 ? pageId : splitPageId;
    return <div className="page-tabs" data-pane={pane} role="tablist" aria-label={`${pane === 0 ? 'Left' : 'Right'} editor tabs`}>
      {ids.map((id) => {
        const realTab = nodes.find((node) => node.id === id && node.kind === 'page');
        const tab = realTab ?? (isNewTab(id) ? { id, title: 'New tab', parent_id: null } : null);
        if (!tab) return null;
        return <div key={tab.id} data-page-id={tab.id} className={`page-tab ${selectedId === tab.id ? 'active' : ''} ${selectedId === tab.id && activePane === pane ? 'focused' : ''} ${tabGhost && tabDrop?.pane === pane && tabDrop.targetId === tab.id ? `drop-${tabDrop.edge}` : ''}`} role="tab" aria-selected={selectedId === tab.id} tabIndex={0}
          onPointerDown={(event) => { if (event.button === 0 && !(event.target as HTMLElement).closest('button')) { tabPointer.current = { id: tab.id, pane, x: event.clientX, y: event.clientY }; event.currentTarget.setPointerCapture(event.pointerId); } }}
          onPointerCancel={() => { tabPointer.current = null; setTabDrop(null); setTabGhost(null); }}
          onClick={() => { if (suppressTabClick.current) return; pane === 0 ? setPageId(tab.id) : setSplitPageId(tab.id); setActivePane(pane); if (realTab) setSectionId(realTab.parent_id); }}
          onDoubleClick={(event) => { if (realTab && !(event.target as HTMLElement).closest('button')) void renameNode(realTab); }} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); event.currentTarget.click(); } }}>
          {isNewTab(tab.id) ? <Plus size={14} /> : documentIcons.has(tab.id) ? <img className="material-file-icon" src={documentIcons.get(tab.id)} alt="" /> : <FileText size={14} />}<span>{tab.title}</span><button title={`Close ${tab.title}`} aria-label={`Close ${tab.title}`} onClick={(event) => { event.stopPropagation(); closeTab(tab.id, pane); }}><X size={13} /></button>
        </div>;
      })}
      {tabGhost && tabDrop?.pane === pane && !tabDrop.targetId && !tabDrop.split && <span className="tab-drop-end" aria-hidden="true" />}
      {pane === 0 ? <button className="split-tab-button" title="Move current page to the right" aria-label="Move current page to the right" disabled={!pageId} onClick={() => pageId && splitTab(pageId)}><PanelRight size={16} /></button> : <button className="split-tab-button" title="Close right editor group" aria-label="Close right editor group" onClick={() => { setOpenTabs((before) => [...before, ...rightTabs.filter((id) => !before.includes(id))]); setPageId(splitPageId ?? pageId); setRightTabs([]); setSplitPageId(null); setActivePane(0); }}><X size={15} /></button>}
    </div>;
  };

  return <div className={`app-shell ${platform.mobile ? 'mobile' : ''} ${focusMode ? 'focus-mode' : ''} ${focusMode && focusScope === 'both' ? 'focus-both' : ''}`}>
    {spotifyEnabled && <SpotifyControls open={spotifyOpen} onOpen={() => void runExtension(SPOTIFY_OPEN_COMMAND)} onClose={closeSpotify} />}
    {!platform.mobile && <header className="window-titlebar"><div className="window-logo" title="omniNote"><img src={appIcon} width={22} height={22} alt="omniNote" /></div><div className="window-drag-region" data-tauri-drag-region /><div className="window-controls"><button title="Minimize" aria-label="Minimize window" onClick={() => window.whiteboard.windowAction('minimize')}><Minus size={15} /></button><button title={maximized ? 'Restore' : 'Maximize'} aria-label={maximized ? 'Restore window' : 'Maximize window'} onClick={() => window.whiteboard.windowAction('maximize').then(setMaximized)}>{maximized ? <Copy size={13} /> : <Maximize2 size={13} />}</button><button className="window-close" title="Close" aria-label="Close window" onClick={() => window.whiteboard.windowAction('close')}><X size={17} /></button></div></header>}

    <div className="app-body">
      <nav className="activity-rail" aria-label="Primary navigation"><button className={activePanel === 'explorer' ? 'active' : ''} title="Toggle notebooks and pages" aria-label="Toggle notebooks and pages" aria-expanded={activePanel === 'explorer'} onClick={() => setActivePanel((panel) => panel === 'explorer' ? null : 'explorer')}><BookOpen size={20} /></button><button className={activePanel === 'search' ? 'active' : ''} title="Search" aria-label="Search" aria-expanded={activePanel === 'search'} onClick={() => activePanel === 'search' ? setActivePanel('explorer') : openSearch('notebook')}><Search size={20} /></button>{platform.extensions && <button className={activePanel === 'extensions' ? 'active' : ''} title="Extensions" aria-label="Extensions" aria-expanded={activePanel === 'extensions'} onClick={() => setActivePanel((panel) => panel === 'extensions' ? null : 'extensions')}><Puzzle size={20} /></button>}{['available', 'downloaded'].includes(updateStatus.state) && <button className="update-trigger" title={`Install omniNote ${updateStatus.version ?? 'update'}`} aria-label={`Install update ${updateStatus.version ?? ''}`} onClick={promptUpdate}><Download size={19} /><span className="update-dot" /></button>}<button className={`settings-trigger ${activePanel === 'settings' ? 'active' : ''}`} title="Settings" aria-label="Settings" aria-expanded={activePanel === 'settings'} onClick={() => setActivePanel((panel) => panel === 'settings' ? null : 'settings')}><Settings2 size={20} /></button></nav>
      {activePanel && <aside className={`notebook-sidebar${activePanel === 'search' ? ' workspace-search-sidebar' : ''}`} aria-label={activePanel === 'explorer' ? 'Explorer' : activePanel === 'search' ? 'Search' : activePanel === 'extensions' ? 'Extensions' : 'Settings'} style={{ width: sidebarWidth, flexBasis: sidebarWidth }}>
        {activePanel === 'explorer' ? <>
        <div className="sidebar-title"><span>EXPLORER</span><div className="sidebar-create" ref={createRef}><button className="icon-button small" title="Create" aria-label="Create notebook, folder, or page" aria-expanded={createMenuOpen} aria-haspopup="menu" onClick={() => setCreateMenuOpen((open) => !open)}><Plus size={16} /></button>{createMenuOpen && <div className="sidebar-create-menu" role="menu"><button role="menuitem" onClick={() => { setCreateMenuOpen(false); void createNode('notebook', null); }}>New notebook</button><button role="menuitem" disabled={!sectionId && !nodes.some((node) => node.kind === 'notebook')} onClick={() => { setCreateMenuOpen(false); void createNode('folder', sectionId ?? nodes.find((node) => node.kind === 'notebook')?.id ?? null); }}>New folder</button><button role="menuitem" disabled={!sectionId && !nodes.some((node) => node.kind === 'notebook')} onClick={() => { setCreateMenuOpen(false); void createNode('page', sectionId ?? nodes.find((node) => node.kind === 'notebook')?.id ?? null); }}>New page</button></div>}</div></div>
        <div className="tree-scroll" role="tree" aria-label="Notebooks" onScroll={() => setOpenTreeMenuId(null)} onDragOver={(event) => { if (event.dataTransfer.types.includes('Files') && sectionId) event.preventDefault(); }} onDrop={(event) => { if (event.dataTransfer.files.length && sectionId) { event.preventDefault(); void importFilesToSection(Array.from(event.dataTransfer.files), sectionId); } }}>
          {(childrenByParent.get(null) ?? []).filter((node) => node.kind === 'notebook').map((node) => <TreeItem key={node.id} node={node} childrenByParent={childrenByParent} documentIcons={documentIcons} depth={0} expanded={expanded} openMenuId={openTreeMenuId} onOpenMenu={setOpenTreeMenuId} onToggle={(id) => setExpanded((before) => { const next = new Set(before); next.has(id) ? next.delete(id) : next.add(id); return next; })} selectedSectionId={sectionId} selectedPageId={activePageId} treeDrop={treeDrag?.target ?? null} dragSourceId={treeDrag?.id ?? null} onTreePointerDown={(id, event) => { treePointer.current = { id, x: event.clientX, y: event.clientY }; event.currentTarget.setPointerCapture(event.pointerId); }} onTreePointerCancel={() => { treePointer.current = null; setTreeDrag(null); }} suppressTreeClick={suppressTreeClick} onSelect={(selected) => { if (selected.kind === 'page') openPage(selected.id, selected.parent_id); else { openPage(firstPageIn(nodes, selected.id), selected.id); setExpanded((before) => new Set([...before, selected.id])); } }} onCreate={createNode} onRename={renameNode} onDelete={deleteNode} onImportFiles={importFilesToSection} onPickDocuments={pickDocumentsForSection} onReveal={(selected) => window.whiteboard.revealNode(selected.id).catch(notifyError)} onAppearance={setFolderAppearance} />)}
          {!nodes.length && <div className="empty-sidebar">Create your first notebook to begin.</div>}
        </div>
        <button className="new-page" disabled={!section} onClick={() => section && createNode('page', section.id)}><Plus size={15} /> New page</button>
        {!!extensions.filter((item) => item.enabled).flatMap((item) => item.manifest.contributes.sidebar ?? []).length && <div className="sidebar-footer">{extensions.filter((item) => item.enabled).flatMap((item) => item.manifest.contributes.sidebar ?? []).map((entry) => <button key={entry.command} onClick={() => runExtension(entry.command)}><Puzzle size={16} /> {entry.label}</button>)}</div>}
        </> : activePanel === 'search' ? <SearchPanel snapshot={snapshot} activePageId={isNewTab(activePageId) ? null : activePageId} mode={searchMode} focusToken={searchFocusToken} inkSearch={Boolean(platform.inkSearch)} onModeChange={(mode) => { setSearchMode(mode); setSearchFocusToken((value) => value + 1); }} onOpen={openSearchHit} onClose={() => setActivePanel('explorer')} /> : activePanel === 'extensions' ? <ExtensionsPanel extensions={extensions} onToggle={toggleExtension} onSearch={searchMarketplace} onInstall={installMarketplace} onSetting={async (id, key, value) => { try { await window.whiteboard.setExtensionSetting(id, key, value); await refreshExtensions(); } catch (error) { notifyError(error); } }} /> : <SettingsPanel theme={theme} onThemeChange={(value) => { setTheme(value); setUiColor(''); }} accentColor={accentColor} onAccentChange={setAccentColor} uiColor={uiColor} onUiColorChange={setUiColor} pageColor={paperColor} onPageColorChange={(value) => void changePaperColor(value)} keybindings={keybindings} onBindingChange={(command, shortcut) => setKeybindings((before) => ({ ...before, [command]: shortcut }))} onResetBindings={() => { setKeybindings({ ...DEFAULT_BINDINGS }); setMousePanButton('middle'); }} mousePanButton={mousePanButton} onMousePanButtonChange={setMousePanButton} updateStatus={updateStatus} onCheckUpdates={checkUpdates} directory={snapshot.directory} onOpenWorkspace={() => window.whiteboard.openWorkspaceFolder().catch(notifyError)} />}
        <div className="sidebar-width-resizer" role="separator" aria-label="Resize sidebar" aria-orientation="vertical" aria-valuemin={190} aria-valuemax={380} aria-valuenow={sidebarWidth} tabIndex={0} onPointerDown={resizeSidebar} onKeyDown={(event) => { if (event.key === 'ArrowLeft') setSidebarWidth((size) => Math.max(190, size - 10)); if (event.key === 'ArrowRight') setSidebarWidth((size) => Math.min(380, size + 10)); }} />
      </aside>}
      <main className="editor-area" style={{ '--split-percent': `${splitRatio}%` } as React.CSSProperties} onDragOverCapture={(event) => { if (!event.dataTransfer.types.includes('Files')) return; event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; setFileDropPane((event.target as HTMLElement).closest('.canvas-viewport') ? null : paneAtDrop(event)); }} onDragLeave={(event) => { const bounds = event.currentTarget.getBoundingClientRect(); if (event.clientX <= bounds.left || event.clientX >= bounds.right || event.clientY <= bounds.top || event.clientY >= bounds.bottom) setFileDropPane(null); }} onDropCapture={(event) => { if (!event.dataTransfer.files.length) return; setFileDropPane(null); if ((event.target as HTMLElement).closest('.canvas-viewport')) return; event.preventDefault(); event.stopPropagation(); void openDroppedFiles(Array.from(event.dataTransfer.files), paneAtDrop(event)).catch(notifyError); }}>
        <div className={`editor-tabs-row ${rightTabs.length ? 'split' : ''}`}>{renderTabStrip(0)}{rightTabs.length > 0 && renderTabStrip(1)}</div>
        <div className="workspace-toolbar" ref={setToolbarHost} />
        <div className={`editor-panes ${rightTabs.length ? 'split' : ''} ${tabDrop?.split && tabGhost ? 'drag-split-preview' : ''}`}>{renderPane(pageId, 0)}{rightTabs.length > 0 && <><div className="pane-resizer" role="separator" aria-label="Resize editor groups" aria-orientation="vertical" aria-valuemin={20} aria-valuemax={80} aria-valuenow={Math.round(splitRatio)} tabIndex={0} onPointerDown={(event) => { event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); }} onPointerMove={(event) => { if (!event.currentTarget.hasPointerCapture(event.pointerId)) return; const rect = event.currentTarget.parentElement!.getBoundingClientRect(); setSplitRatio(Math.min(80, Math.max(20, (event.clientX - rect.left) / rect.width * 100))); }} onPointerUp={(event) => event.currentTarget.releasePointerCapture(event.pointerId)} onKeyDown={(event) => { if (event.key === 'ArrowLeft') setSplitRatio((value) => Math.max(20, value - 2)); if (event.key === 'ArrowRight') setSplitRatio((value) => Math.min(80, value + 2)); }} />{renderPane(splitPageId, 1)}</>}</div>
      </main>
    </div>
    {focusMode && <button className="focus-exit" onClick={() => void toggleFocus()}><Minimize2 size={15} /> Exit full screen</button>}

    {tabGhost && <div className="drag-ghost tab-ghost" style={{ left: tabGhost.x + 12, top: tabGhost.y + 12 }} aria-hidden="true"><FileText size={14} />{nodes.find((item) => item.id === tabGhost.id)?.title}</div>}
    {treeDrag && <div className="drag-ghost tree-ghost" style={{ left: treeDrag.x + 12, top: treeDrag.y + 12 }} aria-hidden="true"><FileText size={14} />{nodes.find((item) => item.id === treeDrag.id)?.title}</div>}

    {dialogRequest && <div className="modal-backdrop" onClick={() => finishDialog(null)}><form className="modal input-dialog" onClick={(event) => event.stopPropagation()} onSubmit={(event) => { event.preventDefault(); finishDialog(dialogRequest.mode === 'confirm' ? 'yes' : dialogValue.trim()); }} onKeyDown={(event) => { if (event.key === 'Escape') finishDialog(null); }}><div className="modal-head"><h2>{dialogRequest.title}</h2><button className="icon-button" type="button" onClick={() => finishDialog(null)}><X size={18} /></button></div>{dialogRequest.message && <p>{dialogRequest.message}</p>}{dialogRequest.mode === 'text' && <input autoFocus aria-label={dialogRequest.title} value={dialogValue} onChange={(event) => setDialogValue(event.target.value)} maxLength={200} required />}<div className="dialog-actions"><button type="button" onClick={() => finishDialog(null)}>Cancel</button><button type="submit" className={dialogRequest.action === 'Delete' ? 'danger' : 'primary'}>{dialogRequest.action}</button></div></form></div>}
    {printing && <div className="toast" role="status">Preparing A4 pages… <button onClick={() => printing.abort()}>Cancel</button></div>}
    {toast && <div className="toast" role="status">{toast}<button aria-label="Dismiss notification" onClick={() => setToast('')}><X size={13} /></button></div>}
  </div>;
}
function ExtensionsPanel({ extensions, onToggle, onSetting, onSearch, onInstall }: { extensions: ExtensionInfo[]; onToggle(item: ExtensionInfo, enabled: boolean): void; onSetting(id: string, key: string, value: boolean | string): void; onSearch(query: string): Promise<MarketplaceSearch>; onInstall(entry: MarketplaceEntry): Promise<void> }) {
  const [query, setQuery] = useState('');
  const [settingsId, setSettingsId] = useState<string | null>(null);
  const visible = extensions.filter((item) => `${item.manifest.name} ${item.manifest.id} ${item.manifest.version}`.toLowerCase().includes(query.trim().toLowerCase()));
  return <div className="extensions-panel">
    <div className="sidebar-title"><span>EXTENSIONS</span><span className="extension-count">{extensions.length}</span></div>
    <label className="extension-search"><Search size={15} /><input aria-label="Search extensions" placeholder="Search extensions" value={query} onChange={(event) => setQuery(event.target.value)} />{query && <button title="Clear search" aria-label="Clear search" onClick={() => setQuery('')}><X size={14} /></button>}</label>
    <div className="extensions-list">
      <div className="marketplace-section-label">Installed</div>
      {visible.map((item) => <div className="extension-entry" key={item.manifest.id}>
        <div className="extension-entry-main" title={item.manifest.id}><Puzzle size={18} /><div><strong>{item.manifest.name}</strong><small>v{item.manifest.version} · {item.enabled ? 'Enabled' : 'Disabled'}</small></div><label className="mini-toggle" title={`${item.enabled ? 'Disable' : 'Enable'} ${item.manifest.name}`}><input type="checkbox" aria-label={`${item.enabled ? 'Disable' : 'Enable'} ${item.manifest.name}`} checked={item.enabled} onChange={(event) => onToggle(item, event.target.checked)} /></label></div>
        {!!item.manifest.contributes.settings?.length && item.enabled && <div className="extension-entry-detail"><button onClick={() => setSettingsId(settingsId === item.manifest.id ? null : item.manifest.id)} aria-expanded={settingsId === item.manifest.id}>Settings <ChevronDown size={12} /></button></div>}
        {settingsId === item.manifest.id && item.enabled && <div className="extension-settings">{item.manifest.contributes.settings?.map((setting) => <label key={setting.key}>{setting.label}{setting.type === 'boolean' ? <input type="checkbox" checked={Boolean(item.settings[setting.key])} onChange={(event) => onSetting(item.manifest.id, setting.key, event.target.checked)} /> : <input type="text" key={`${item.manifest.id}:${setting.key}`} defaultValue={String(item.settings[setting.key] ?? '')} onBlur={(event) => onSetting(item.manifest.id, setting.key, event.target.value)} />}</label>)}</div>}
      </div>)}
      {!visible.length && <p className="extensions-empty">{query ? 'No installed extensions match your search.' : 'No local extensions found.'}</p>}
      <MarketplacePanel query={query} installedIds={new Set(extensions.map((item) => item.manifest.id))} search={onSearch} install={onInstall} />
    </div>
  </div>;
}

function SettingsPanel({ theme, onThemeChange, accentColor, onAccentChange, uiColor, onUiColorChange, pageColor, onPageColorChange, keybindings, onBindingChange, onResetBindings, mousePanButton, onMousePanButtonChange, updateStatus, onCheckUpdates, directory, onOpenWorkspace }: { theme: ThemeId; onThemeChange(value: ThemeId): void; accentColor: string; onAccentChange(value: string): void; uiColor: string; onUiColorChange(value: string): void; pageColor: string; onPageColorChange(value: string): void; keybindings: typeof DEFAULT_BINDINGS; onBindingChange(command: KeybindingCommand, shortcut: string): void; onResetBindings(): void; mousePanButton: MousePanButton; onMousePanButtonChange(value: MousePanButton): void; updateStatus: UpdateStatus; onCheckUpdates(): void; directory: string; onOpenWorkspace(): void }) {
  return <div className="settings-panel">
    <div className="sidebar-title"><span>SETTINGS</span></div>
    <div className="settings-scroll">
      <div className="settings-section-heading">Appearance</div>
      <div className="settings-label">Color Theme</div>
      <div className="theme-options" role="radiogroup" aria-label="Color Theme">
        {themes.map((choice, index) => <button key={choice.id} type="button" role="radio" aria-checked={!uiColor && theme === choice.id} tabIndex={theme === choice.id ? 0 : -1} className={`theme-option ${!uiColor && theme === choice.id ? 'selected' : ''}`} onClick={() => onThemeChange(choice.id)} onKeyDown={(event) => {
          const direction = ['ArrowDown', 'ArrowRight'].includes(event.key) ? 1 : ['ArrowUp', 'ArrowLeft'].includes(event.key) ? -1 : 0;
          if (!direction) return;
          event.preventDefault();
          const next = (index + direction + themes.length) % themes.length;
          onThemeChange(themes[next].id);
          event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('.theme-option')[next]?.focus();
        }}>
          <span className={`theme-preview theme-preview-${choice.id}`} aria-hidden="true"><i /><i /><i /></span>
          <span className="theme-copy"><strong>{choice.name}</strong></span>
          {!uiColor && theme === choice.id && <Check size={15} aria-hidden="true" />}
        </button>)}
      </div>
      <label className="settings-color-row">Workspace color <input type="color" aria-label="Workspace color" value={uiColor || themeBackground[theme]} onChange={(event) => onUiColorChange(event.target.value)} /></label>
      {uiColor && <button type="button" className="settings-reset-color" onClick={() => onUiColorChange('')}>Use theme workspace</button>}
      <label className="settings-color-row">Accent color <input type="color" aria-label="Accent color" value={accentColor || themeAccent[theme]} onChange={(event) => onAccentChange(event.target.value)} /></label>
      {accentColor && <button type="button" className="settings-reset-color" onClick={() => onAccentChange('')}>Use theme accent</button>}
      <label className="settings-color-row">Page color <input type="color" aria-label="Page color" value={pageColor} onChange={(event) => onPageColorChange(event.target.value)} /></label>
      <div className="settings-page-swatches" aria-label="Page color presets">{paperColors.map((choice) => <button key={choice} type="button" aria-label={`Page color ${choice}`} aria-pressed={pageColor === choice} title={choice} style={{ backgroundColor: choice }} onClick={() => onPageColorChange(choice)} />)}</div>
      <KeybindingsSection bindings={keybindings} onChange={onBindingChange} onReset={onResetBindings} mousePanButton={mousePanButton} onMousePanButtonChange={onMousePanButtonChange} />
      <div className="settings-section-heading settings-files-heading">Local files</div>
      <p className="settings-hint settings-workspace-path" title={directory}>{directory}</p>
      <button className="settings-check-update" onClick={onOpenWorkspace}>Open workspace folder</button>
      <div className="settings-section-heading settings-update-heading">Updates</div>
      <p className="settings-update-status" role="status">{updateStatus.message}</p>
      <button className="settings-check-update" disabled={['unavailable', 'checking', 'downloading'].includes(updateStatus.state)} onClick={onCheckUpdates}>Check for updates</button>
    </div>
  </div>;
}

interface TreeProps { node: TreeNode; childrenByParent: Map<string | null, TreeNode[]>; documentIcons: Map<string, string>; depth: number; expanded: Set<string>; openMenuId: string | null; onOpenMenu(id: string | null): void; selectedSectionId: string | null; selectedPageId: string | null; treeDrop: TreeDrop | null; dragSourceId: string | null; suppressTreeClick: { current: boolean }; onTreePointerDown(id: string, event: React.PointerEvent<HTMLDivElement>): void; onTreePointerCancel(): void; onToggle(id: string): void; onSelect(node: TreeNode): void; onCreate(kind: NodeKind, parentId: string | null): void; onRename(node: TreeNode): void; onDelete(node: TreeNode): void; onImportFiles(files: File[], sectionId: string): void; onPickDocuments(sectionId: string): void; onReveal(node: TreeNode): void; onAppearance(node: TreeNode, icon: FolderIcon, color: string): void }
function FolderSymbol({ icon, color, open }: { icon: FolderIcon; color: string; open: boolean }) {
  return <svg className="folder-symbol" viewBox="0 0 20 20" width="18" height="18" aria-hidden="true" style={{ color }}>
    <path fill="currentColor" opacity=".78" d="M2 4.5A1.5 1.5 0 0 1 3.5 3h4l1.5 2H17a1 1 0 0 1 1 1v1H3a1 1 0 0 0-1 1z" />
    {open ? <path fill="currentColor" d="M3 8h14.7a1 1 0 0 1 .97 1.24l-1.55 6.2A2 2 0 0 1 15.18 17H3.3a1.5 1.5 0 0 1-1.46-1.84l1.15-5.57A2 2 0 0 1 4.95 8z" /> : <path fill="currentColor" d="M2 8a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v7.5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 2 15.5z" />}
    {icon === 'docs' && <g fill="none" stroke="#fff" strokeWidth="1.1" strokeLinecap="round"><path d="M7 9.4h5.6v5H7z" /><path d="M8 11h3.5M8 12.5h3.5" /></g>}
    {icon === 'download' && <g fill="none" stroke="#fff" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"><path d="M10 9.5v4.2m-2-2 2 2 2-2M7.2 15h5.6" /></g>}
  </svg>;
}
function TreeItem(props: TreeProps) {
  const { node, childrenByParent, documentIcons, depth, expanded, openMenuId, onOpenMenu, selectedSectionId, selectedPageId, treeDrop, dragSourceId, suppressTreeClick, onTreePointerDown, onTreePointerCancel, onToggle, onSelect, onCreate, onRename, onDelete, onImportFiles, onPickDocuments, onReveal, onAppearance } = props;
  const children = childrenByParent.get(node.id) ?? [];
  const expandable = node.kind !== 'page';
  const menu = openMenuId === node.id;
  const rowRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [menuPosition, setMenuPosition] = useState({ left: 0, top: 0 });
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [renderChildren, setRenderChildren] = useState(expanded.has(node.id));
  useEffect(() => { if (expanded.has(node.id)) { setRenderChildren(true); return; } const timer = window.setTimeout(() => setRenderChildren(false), 150); return () => window.clearTimeout(timer); }, [expanded, node.id]);
  useEffect(() => { if (!menu) setAppearanceOpen(false); }, [menu]);
  useLayoutEffect(() => {
    if (!menu || !rowRef.current || !menuRef.current) return;
    const row = rowRef.current.getBoundingClientRect();
    const popup = menuRef.current.getBoundingClientRect();
    setMenuPosition({
      left: Math.max(8, Math.min(row.right - popup.width + 1, window.innerWidth - popup.width - 8)),
      top: Math.max(8, Math.min(row.bottom - 7, window.innerHeight - popup.height - 8)),
    });
  }, [menu, appearanceOpen, node.id]);
  const [fileDrop, setFileDrop] = useState(false);
  const dropSection = node.kind === 'page' ? node.parent_id : node.id;
  const activate = () => onSelect(node);
  const onDrop = (event: React.DragEvent) => {
    if (!event.dataTransfer.files.length || !dropSection) return;
    event.preventDefault(); event.stopPropagation(); setFileDrop(false);
    onImportFiles(Array.from(event.dataTransfer.files), dropSection);
  };
  return <>
    <div ref={rowRef} className={`tree-item ${selectedPageId === node.id ? 'active' : ''} ${selectedSectionId === node.id ? 'parent-active' : ''} ${treeDrop?.id === node.id ? `drop-${treeDrop.placement}` : fileDrop ? 'drop-inside' : ''} ${dragSourceId === node.id ? 'drag-source' : ''}`} data-node-id={node.id} style={{ paddingLeft: 8 + depth * 17, '--drop-indent': `${8 + depth * 17}px` } as React.CSSProperties} role="treeitem" tabIndex={0} aria-level={depth + 1} aria-selected={selectedPageId === node.id} aria-expanded={expandable ? expanded.has(node.id) : undefined} onPointerDown={(event) => { if (event.button === 0 && !(event.target as HTMLElement).closest('button,.tree-menu')) onTreePointerDown(node.id, event); }} onPointerCancel={onTreePointerCancel} onDragOver={(event) => { if (!event.dataTransfer.types.includes('Files') || !dropSection) return; event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'copy'; setFileDrop(true); }} onDragLeave={() => setFileDrop(false)} onDrop={onDrop} onClick={() => { if (!suppressTreeClick.current) activate(); }} onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); if (!(event.target as HTMLElement).closest('.tree-menu')) onOpenMenu(node.id); }} onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); activate(); } }} onDoubleClick={(event) => { event.stopPropagation(); if (!(event.target as HTMLElement).closest('button,.tree-menu')) void onRename(node); }}>
      {expandable ? <button className="tree-chevron" aria-label={`${expanded.has(node.id) ? 'Collapse' : 'Expand'} ${node.title}`} onClick={(event) => { event.stopPropagation(); onToggle(node.id); }}>{expanded.has(node.id) ? <ChevronDown size={13} /> : <ChevronRight size={13} />}</button> : <span className="tree-chevron" />}
      <span className={`tree-symbol ${node.kind}`}>{node.kind === 'notebook' ? <BookOpen size={15} /> : expandable ? <FolderSymbol icon={node.folder_icon ?? 'default'} color={node.folder_color ?? '#89929e'} open={expanded.has(node.id)} /> : documentIcons.has(node.id) ? <img className="material-file-icon" src={documentIcons.get(node.id)} alt="" /> : <FileText size={15} />}</span>
      <span className="tree-name" title={node.title}>{node.title}</span>
      <button className="tree-more" title={`${node.kind} actions`} aria-label={`${node.kind} actions for ${node.title}`} aria-haspopup="menu" aria-expanded={menu} onClick={(event) => { event.stopPropagation(); onOpenMenu(menu ? null : node.id); }}><MoreHorizontal size={15} /></button>
    </div>
    {menu && createPortal(<div ref={menuRef} className="tree-menu" role="menu" style={menuPosition} onClick={(event) => event.stopPropagation()}>{expandable && <><button role="menuitem" onClick={() => { onCreate('folder', node.id); onOpenMenu(null); }}>New folder</button><button role="menuitem" onClick={() => { onCreate('page', node.id); onOpenMenu(null); }}>New page</button><button role="menuitem" onClick={() => { onPickDocuments(node.id); onOpenMenu(null); }}>Import documents…</button>{node.kind !== 'notebook' && <><button role="menuitem" aria-expanded={appearanceOpen} onClick={() => setAppearanceOpen((before) => !before)}>Folder appearance <ChevronRight size={12} /></button>{appearanceOpen && <div className="folder-appearance" role="group" aria-label="Folder appearance"><div className="folder-icon-choices">{(['default', 'docs', 'download'] as FolderIcon[]).map((icon) => <button key={icon} type="button" className={node.folder_icon === icon ? 'selected' : ''} title={icon === 'default' ? 'Default folder' : icon === 'docs' ? 'Docs folder' : 'Download folder'} aria-label={icon === 'default' ? 'Default folder' : icon === 'docs' ? 'Docs folder' : 'Download folder'} aria-pressed={node.folder_icon === icon} onClick={() => onAppearance(node, icon, node.folder_color ?? '#89929e')}><FolderSymbol icon={icon} color={node.folder_color ?? '#89929e'} open={false} /></button>)}</div><label>Color <input type="color" aria-label="Folder color" value={node.folder_color ?? '#89929e'} onChange={(event) => onAppearance(node, node.folder_icon ?? 'default', event.target.value)} /></label></div>}</>}</> }<button role="menuitem" onClick={() => { onReveal(node); onOpenMenu(null); }}>Show in file manager</button><button role="menuitem" onClick={() => { onRename(node); onOpenMenu(null); }}>Rename</button><button role="menuitem" className="danger" onClick={() => { onDelete(node); onOpenMenu(null); }}>Delete</button></div>, document.body)}
    {expandable && renderChildren && <div className={`tree-children ${expanded.has(node.id) ? 'open' : ''}`} role="group" aria-hidden={!expanded.has(node.id)}><div className="tree-children-inner">{children.map((child) => <TreeItem key={child.id} {...props} node={child} depth={depth + 1} />)}</div></div>}
  </>;
}
