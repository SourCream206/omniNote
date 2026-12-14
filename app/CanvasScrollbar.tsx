import { useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import type { Camera, CanvasObject } from './types';

type Range = { start: number; end: number };
type Drag = { pointerId: number; range: Range; trackTop: number; travel: number; grab: number };

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export default function CanvasScrollbar({ objects, camera, height, canvasId, onScroll, paper }: {
  objects: CanvasObject[];
  paper?: { y: number; count: number; height: number } | null;
  camera: Camera;
  height: number;
  canvasId: string;
  onScroll(y: number): void;
}) {
  const content = useMemo(() => {
    if (paper) return { top: paper.y, bottom: paper.y + paper.height * paper.count };
    let top = 0, bottom = 0;
    for (const object of objects) {
      top = Math.min(top, object.y);
      bottom = Math.max(bottom, object.y + object.height);
    }
    return { top, bottom };
  }, [objects, paper]);

  const liveDrag = useRef<Drag | null>(null);
  const [dragRange, setDragRange] = useState<Range | null>(null);
  const top = -camera.y / camera.zoom;
  const visible = height / camera.zoom;
  const range = dragRange ?? {
    start: Math.min(content.top, top),
    end: Math.max(0, content.bottom - visible, top),
  };
  const distance = range.end - range.start;
  if (height <= 32 || distance * camera.zoom <= 1) return null;

  const thumb = Math.max(32, height * visible / (distance + visible));
  const travel = height - thumb;
  const progress = clamp((top - range.start) / distance, 0, 1);

  function move(pointerY: number, active: Drag) {
    const fraction = clamp((pointerY - active.trackTop - active.grab) / active.travel, 0, 1);
    onScroll(active.range.start + fraction * (active.range.end - active.range.start));
  }

  function pointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || liveDrag.current) return;
    const track = event.currentTarget;
    const bounds = track.getBoundingClientRect();
    const onThumb = (event.target as HTMLElement).classList.contains('canvas-scroll-thumb');
    const active = {
      pointerId: event.pointerId, range, trackTop: bounds.top, travel,
      grab: onThumb ? event.clientY - bounds.top - travel * progress : thumb / 2,
    };
    event.preventDefault();
    track.focus({ preventScroll: true });
    track.setPointerCapture(event.pointerId);
    liveDrag.current = active;
    setDragRange(range);
    if (!onThumb) move(event.clientY, active);
  }

  function finish(event: PointerEvent<HTMLDivElement>) {
    const active = liveDrag.current;
    if (active?.pointerId !== event.pointerId) return;
    if (event.type === 'pointerup') move(event.clientY, active);
    liveDrag.current = null;
    setDragRange(null);
  }

  function keyDown(event: KeyboardEvent<HTMLDivElement>) {
    let next: number;
    switch (event.key) {
      case 'ArrowUp': next = top - 40 / camera.zoom; break;
      case 'ArrowDown': next = top + 40 / camera.zoom; break;
      case 'PageUp': next = top - visible * 0.9; break;
      case 'PageDown': next = top + visible * 0.9; break;
      case 'Home': next = content.top; break;
      case 'End': next = Math.max(content.top, content.bottom - visible); break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
    onScroll(clamp(next, range.start, range.end));
  }

  return <div
    className={`canvas-scrollbar${dragRange ? ' dragging' : ''}`}
    role="scrollbar" tabIndex={0} aria-label="Canvas vertical scroll" aria-controls={canvasId}
    aria-orientation="vertical" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)}
    onPointerDown={pointerDown}
    onPointerMove={(event) => { const active = liveDrag.current; if (active?.pointerId === event.pointerId) move(event.clientY, active); }}
    onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish} onKeyDown={keyDown}
  ><div className="canvas-scroll-thumb" style={{ height: thumb, transform: `translateY(${travel * progress}px)` }} /></div>;
}
