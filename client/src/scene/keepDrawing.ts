import { Color, LinearSRGBColorSpace, type Camera, type Scene, type WebGLRenderer } from 'three';
import type { Drawing } from './useDrawing.ts';

const longestFrameSeconds = 0.1;
/** About 30 pictures a second. Everything moves slowly, and this halves the work for a phone. */
const shortestFrameMs = 28;

type Picture = {
  renderer: WebGLRenderer;
  scene: Scene;
  camera: Camera;
  /** Gets the next picture ready. False means that it is the same as the one before. */
  prepare: (seconds: number) => boolean;
  dispose: () => void;
};

/** Draws until the signal says stop. It rests while the tab is hidden. */
export async function keepDrawing({ canvas, onDrawn, signal }: Drawing, picture: Picture): Promise<void> {
  const { renderer, scene, camera, prepare, dispose } = picture;
  let lastFrame = 0;
  let isBroken = false;
  renderer.debug.onShaderError = () => {
    isBroken = true;
  };

  function draw(now: number, isNeeded: boolean): void {
    if (isBroken) return;
    const seconds = Math.min(Math.max(0, now - lastFrame) / 1_000, longestFrameSeconds);
    lastFrame = now;
    if (prepare(seconds) || isNeeded) renderer.render(scene, camera);
  }

  const drawInTime = (now: number): void => {
    if (now - lastFrame >= shortestFrameMs) draw(now, false);
  };
  function resize(): void {
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
    draw(performance.now(), true); // at once, because a new size empties the canvas
  }
  const pauseWhenHidden = (): void => renderer.setAnimationLoop(document.hidden ? null : drawInTime);
  const lose = (): void => onDrawn(false);
  // Three.js listens first and gets everything ready again before this runs.
  function restore(): void {
    draw(performance.now(), true);
    onDrawn(!isBroken);
  }

  const sizes = new ResizeObserver(resize);
  function stop(): void {
    onDrawn(false);
    sizes.disconnect();
    document.removeEventListener('visibilitychange', pauseWhenHidden);
    canvas.removeEventListener('webglcontextlost', lose);
    canvas.removeEventListener('webglcontextrestored', restore);
    renderer.setAnimationLoop(null);
    dispose();
    renderer.dispose();
  }

  // The graphics card first has to translate the shader. The page stays usable meanwhile.
  await renderer.compileAsync(scene, camera);
  if (!signal.aborted) resize();
  if (signal.aborted || isBroken) return stop();

  sizes.observe(canvas);
  document.addEventListener('visibilitychange', pauseWhenHidden);
  canvas.addEventListener('webglcontextlost', lose);
  canvas.addEventListener('webglcontextrestored', restore);
  signal.addEventListener('abort', stop);
  pauseWhenHidden();
  onDrawn(true);
}

/** The colours behind a name in styles.css. */
export function readColours(name: string, count: number): Color[] {
  const found = getComputedStyle(document.documentElement).getPropertyValue(name).match(/#[0-9a-f]+/gi) ?? [];
  if (found.length !== count) throw new Error(`${name} in styles.css needs ${count} colours.`);
  // LinearSRGBColorSpace stops Three.js from changing them. They are drawn as they are.
  return found.map((hex) => new Color().setStyle(hex, LinearSRGBColorSpace));
}
