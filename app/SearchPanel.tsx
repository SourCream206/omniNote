import { useEffect, useMemo, useRef, useState } from 'react';
import { FileText, PenLine, Search, X } from 'lucide-react';
import type { InkSearchLine, InkSearchStroke, Snapshot } from './types';
import { inkStrokesForPage, searchWorkspace, type SearchHit } from './workspaceSearch';

export default function SearchPanel({ snapshot, activePageId, mode, query, focusToken, inkSearch, onModeChange, onQueryChange, onOpen, onClose }: {
  snapshot: Snapshot; activePageId: string | null; mode: 'tab' | 'notebook'; query: string; focusToken: number; inkSearch: boolean;
  onModeChange(mode: 'tab' | 'notebook'): void; onQueryChange(query: string): void; onOpen(hit: SearchHit): void; onClose(): void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [recognition, setRecognition] = useState<{ strokes: InkSearchStroke[]; lines: InkSearchLine[]; failed: boolean } | null>(null);
  const [activeHit, setActiveHit] = useState<SearchHit | null>(null);
  const searchingInk = inkSearch && mode === 'tab';
  const strokes = useMemo(() => searchingInk && activePageId ? inkStrokesForPage(snapshot.objects, activePageId) : [], [searchingInk, snapshot.objects, activePageId]);
  const ink = recognition?.strokes === strokes ? recognition : null;
  const readingInk = strokes.length > 0 && !ink;
  const hits = useMemo(() => searchWorkspace(snapshot, mode, activePageId, query, ink?.lines), [snapshot, mode, activePageId, query, ink]);

  useEffect(() => {
    if (!strokes.length) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const lines = await window.whiteboard.recognizeInk(strokes);
        if (!cancelled) setRecognition({ strokes, lines, failed: false });
      } catch {
        if (!cancelled) setRecognition({ strokes, lines: [], failed: true });
      }
    }, 300);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [strokes]);

  function openHit(hit: SearchHit) {
    setActiveHit(hit);
    onOpen(hit);
  }

  useEffect(() => input.current?.focus(), [focusToken, mode]);
  return <div className="workspace-search-panel" onKeyDown={(event) => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    onClose();
  }}>
    <div className="sidebar-title"><span>SEARCH</span><button className="icon-button small" aria-label="Close search" onClick={onClose}><X size={15} /></button></div>
    <div className="search-scope" role="group" aria-label="Search scope"><button className={mode === 'tab' ? 'active' : ''} aria-pressed={mode === 'tab'} onClick={() => onModeChange('tab')}>Current tab</button><button className={mode === 'notebook' ? 'active' : ''} aria-pressed={mode === 'notebook'} onClick={() => onModeChange('notebook')}>Notebook</button></div>
    <label className="extension-search"><Search size={15} /><input ref={input} aria-label={mode === 'tab' ? 'Search current tab' : 'Search notebook'} placeholder={mode === 'tab' ? 'Find in current tab' : 'Find in notebook'} value={query} onChange={(event) => onQueryChange(event.target.value)} onKeyDown={(event) => {
      if (event.key !== 'Enter' || event.nativeEvent.isComposing || !hits.length) return;
      event.preventDefault();
      const index = activeHit ? hits.indexOf(activeHit) : -1;
      const next = event.shiftKey ? (index <= 0 ? hits.length - 1 : index - 1) : (index + 1) % hits.length;
      openHit(hits[next]);
    }} />{query && <button title="Clear search" aria-label="Clear search" onClick={() => { onQueryChange(''); input.current?.focus(); }}><X size={14} /></button>}</label>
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
