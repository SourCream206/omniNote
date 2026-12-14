import { useEffect, useRef } from 'react';
import { readHandwriting, replaceWriting } from './handwriting';
import type { CanvasObject } from './types';

export function useInkToText(objects: React.RefObject<CanvasObject[]>, commit: (objects: CanvasObject[]) => void, onError: (error: unknown) => void) {
  const pending = useRef<CanvasObject[]>([]);
  const timer = useRef<number | undefined>(undefined);
  const request = useRef<AbortController | null>(null);

  function pause() {
    window.clearTimeout(timer.current);
    request.current?.abort();
    request.current = null;
  }

  function cancel() {
    pause();
    pending.current = [];
  }

  useEffect(() => cancel, []);

  async function recognize(writing: CanvasObject[]) {
    const controller = new AbortController();
    request.current = controller;
    try {
      const lines = await readHandwriting(writing, controller.signal);
      if (controller.signal.aborted) return;
      const context = document.createElement('canvas').getContext('2d');
      const font = getComputedStyle(document.body).fontFamily;
      const next = replaceWriting(objects.current, writing, lines, (text, size) => {
        if (!context) return text.length * size;
        context.font = size + 'px ' + font;
        return context.measureText(text).width;
      });
      if (next !== objects.current) commit(next);
      else onError('No words recognized. Your ink was kept.');
    } catch {
      if (!controller.signal.aborted) onError('Could not convert the handwriting. Your ink was kept. Check Windows handwriting language support.');
    } finally {
      if (request.current === controller) cancel();
    }
  }

  function schedule(stroke?: CanvasObject) {
    pause();
    if (stroke) pending.current.push(stroke);
    if (pending.current.length) timer.current = window.setTimeout(() => void recognize([...pending.current]), 900);
  }

  return { pause, cancel, schedule };
}
