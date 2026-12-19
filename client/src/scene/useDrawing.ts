import { useEffect, useRef, useState } from 'react';

export type Drawing = {
  canvas: HTMLCanvasElement;
  context: WebGL2RenderingContext;
  /** Says whether the canvas has a picture. Without one, the page shows its flat version. */
  onDrawn: (isDrawn: boolean) => void;
  /** Stops everything when it is aborted. */
  signal: AbortSignal;
};

/**
 * Draws on a canvas with Three.js. `start` runs once, when the page opens, and loads
 * the drawing code then, because Three.js is large.
 */
export function useDrawing(antialias: boolean, start: (drawing: Drawing) => Promise<void>) {
  const [isDrawn, setDrawn] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const firstStart = useRef(start);

  useEffect(() => {
    // Null when the browser has no WebGL, or only a slow one without a graphics card.
    const context = canvas.current?.getContext('webgl2', { antialias, depth: false, failIfMajorPerformanceCaveat: true });
    if (!canvas.current || !context) return;
    const stop = new AbortController();
    firstStart.current({ canvas: canvas.current, context, onDrawn: setDrawn, signal: stop.signal })
      // The game works without it, so after a failed download the flat version stays.
      .catch((error: unknown) => console.warn('The scene could not be drawn.', error));
    return () => stop.abort();
  }, [antialias]);

  return { canvas, isDrawn };
}
