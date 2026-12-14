import { useEffect, useMemo, useRef, useState } from 'react';
import { FileText, PenLine, Search, X } from 'lucide-react';
import type { CanvasObject, InkSearchLine, Snapshot } from './types';
import { isWriting, readHandwriting } from './handwriting';
import { buildSearchIndex, type SearchHit } from './workspaceSearch';

export default function SearchPanel({ snapshot, activePageId, mode, focusToken, inkSearch, onModeChange, onOpen, onClose }: {
  snapshot: Snapshot; activePageId: string | null; mode: 'tab' | 'notebook'; focusToken: number; inkSearch: boolean;
  onModeChange(mode: 'tab' | 'notebook'): void; onOpen(hit: SearchHit): void; onClose(): void;
}) {
  const [query, setQuery] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const [recognition, setRecognition] = useState<{ writing: CanvasObject[]; lines: InkSearchLine[]; failed: boolean; done: boolean } | null>(null);
  const [activeHit, setActiveHit] = useState<SearchHit | null>(null);
  const searchingInk = inkSearch && mode === 'tab';
  const { objects, nodes, assets, documentPages } = snapshot;
  const writing = useMemo(() => searchingInk && activePageId ? objects.filter(o => o.page_id === activePageId && isWriting(o)) : [], [searchingInk, objects, activePageId]);
  const ink = recognition?.writing === writing ? recognition : null;
  const readingInk = writing.length > 0 && !ink?.done;
  const search = useMemo(() => buildSearchIndex({ nodes, objects, assets, documentPages }, mode, activePageId, ink?.lines),
    [nodes, objects, assets, documentPages, mode, activePageId, ink?.lines]);
  const hits = useMemo(() => search(query), [search, query]);

  useEffect(() => {
    if (!writing.length) return;
    const controller = new AbortController();
    let lines: InkSearchLine[] = [];
    const timer = window.setTimeout(() => {
      readHandwriting(writing, controller.signal, partial => {
        lines = partial;
        setRecognition({ writing, lines, done: false, failed: false });
      }).then(() => {
        if (!controller.signal.aborted) setRecognition({ writing, lines, done: true, failed: false });
      }).catch(() => {
        if (!controller.signal.aborted) setRecognition({ writing, lines, done: true, failed: true });
      });
    }, 0);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [writing]);

  useEffect(() => setActiveHit(null), [query, mode, activePageId]);

  function openHit(hit: SearchHit) {
    setActiveHit(hit);
    onOpen(hit);
  }

  useEffect(() => { setQuery(''); input.current?.focus(); }, [focusToken, mode]);
  return <div className="workspace-search-panel" onKeyDown={(event) => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    onClose();
  }}>
    <div className="sidebar-title"><span>SEARCH</span><button className="icon-button small" aria-label="Close search" onClick={onClose}><X size={15} /></button></div>
    <div className="search-scope" role="group" aria-label="Search scope"><button className={mode === 'tab' ? 'active' : ''} aria-pressed={mode === 'tab'} onClick={() => onModeChange('tab')}>Current tab</button><button className={mode === 'notebook' ? 'active' : ''} aria-pressed={mode === 'notebook'} onClick={() => onModeChange('notebook')}>Notebook</button></div>
    <label className="extension-search"><Search size={15} /><input ref={input} aria-label={mode === 'tab' ? 'Search current tab' : 'Search notebook'} placeholder={mode === 'tab' ? 'Find in current tab' : 'Find in notebook'} value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => {
      if (event.key !== 'Enter' || event.nativeEvent.isComposing || !hits.length) return;
      event.preventDefault();
      const index = activeHit ? hits.findIndex(hit => hit.pageId === activeHit.pageId && hit.kind === activeHit.kind && hit.objectId === activeHit.objectId && hit.inkBounds === activeHit.inkBounds) : -1;
      const next = event.shiftKey ? (index <= 0 ? hits.length - 1 : index - 1) : (index + 1) % hits.length;
      openHit(hits[next]);
    }} />{query && <button title="Clear search" aria-label="Clear search" onClick={() => { setQuery(''); input.current?.focus(); }}><X size={14} /></button>}</label>
    <div className="workspace-search-results" role="region" aria-live="polite" aria-label="Search results">
      {!query.trim() ? <p>{searchingInk ? 'Search notes, handwriting, and file names.' : 'Search page titles, notes, and file names.'}</p> : hits.length ? <>
        {hits.map((hit, index) => <button key={`${hit.pageId}:${hit.objectId ?? hit.kind}:${index}`} className="workspace-search-result" aria-current={hit === activeHit || undefined} onClick={() => openHit(hit)}>
          {hit.kind === 'ink' ? <PenLine size={15} aria-hidden="true" /> : <FileText size={15} aria-hidden="true" />}
          <span><strong>{hit.kind === 'ink' ? 'Handwriting' : hit.title}</strong>{hit.excerpt && <small>{hit.excerpt}</small>}</span>
        </button>)}
        {hits.length === 100 && <p>Showing the first 100 matches.</p>}
      </> : !readingInk && <p>No matches in this {mode === 'tab' ? 'tab' : 'notebook'}.</p>}
      {query.trim() && readingInk && <p>Reading handwriting…</p>}
      {query.trim() && ink?.failed && <p>Handwriting search is unavailable. Text search is still active.</p>}
    </div>
  </div>;
}
