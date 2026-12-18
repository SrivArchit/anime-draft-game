// The sky, the moon and the sea behind every page, drawn with Three.js. Scene.tsx
// loads this file only when the browser can draw it, because Three.js is large.

import { Camera, Color, LinearSRGBColorSpace, Mesh, PlaneGeometry, Scene, ShaderMaterial, Vector2, Vector3, WebGLRenderer } from 'three';
import { paintClouds } from './clouds.ts';
import { widestRadius, type Moon, type Spot } from './moon.ts';
import { fragmentShader, vertexShader } from './skyShader.ts';

/** What to draw right now. `isStill` is for players who asked their device for less motion. */
export type SkyView = { spot: Spot; moon: Moon; isStill: boolean };

type Options = {
  canvas: HTMLCanvasElement;
  context: WebGL2RenderingContext;
  read: () => SkyView;
  /** Says whether the canvas has a picture. Without one, the page shows the plain moon. */
  onDrawn: (isDrawn: boolean) => void;
  /** Stops everything when it is aborted. */
  signal: AbortSignal;
};

const longestFrameSeconds = 0.1;
/** About 30 pictures a second. The clouds are slow, and this halves the work for a phone. */
const shortestFrameMs = 28;

// Each of these has three colours in styles.css: full moon, half dark, last seconds.
const changing = {
  skyLow: '--sky-low',
  skyMiddle: '--sky-middle',
  skyHigh: '--sky-high',
  cloudLight: '--cloud-light',
  cloudShade: '--cloud-shade',
  cloudDark: '--cloud-dark',
  sea: '--sea',
  seaLine: '--sea-line',
  seaMoonlight: '--sea-moonlight',
  horizonLine: '--horizon-line',
};
const fixed = {
  moonLight: '--purple',
  moonShade: '--moon-shade',
  moonShadow: '--bg',
  crimson: '--crimson',
  starlight: '--text',
};

function readColours(name: string, count: number): Color[] {
  const found = getComputedStyle(document.documentElement).getPropertyValue(name).match(/#[0-9a-f]+/gi) ?? [];
  if (found.length !== count) throw new Error(`${name} in styles.css needs ${count} colours.`);
  // LinearSRGBColorSpace stops Three.js from changing them. The shader uses them as they are.
  return found.map((hex) => new Color().setStyle(hex, LinearSRGBColorSpace));
}

/** Draws until the signal says stop. */
export async function startSky({ canvas, context, read, onDrawn, signal }: Options): Promise<void> {
  if (signal.aborted) return; // the page has started another one on the same canvas
  const renderer = new WebGLRenderer({ canvas, context });
  const shades = Object.entries(changing).map(([name, css]) => ({ now: new Color(), name, all: readColours(css, 3) }));
  const uniforms = {
    size: { value: new Vector2() },
    moon: { value: new Vector3() },
    horizon: { value: 0 },
    shadow: { value: 0 },
    ending: { value: 0 },
    crimsonPart: { value: 0 },
    time: { value: 0 },
    onePixel: { value: 1 },
    clouds: { value: paintClouds() },
    ...Object.fromEntries(shades.map(({ name, now }) => [name, { value: now }])),
    ...Object.fromEntries(Object.entries(fixed).map(([name, css]) => [name, { value: readColours(css, 1)[0] }])),
  };
  const material = new ShaderMaterial({ uniforms, vertexShader, fragmentShader, depthTest: false, depthWrite: false });
  const picture = new Mesh(new PlaneGeometry(2, 2), material); // covers the whole window
  picture.frustumCulled = false;
  const scene = new Scene().add(picture);
  const camera = new Camera();

  let isBroken = false;
  renderer.debug.onShaderError = () => {
    isBroken = true;
  };

  // What is drawn. It follows what `read` says within about 0.3 seconds, so nothing jumps.
  let shown: number[] | null = null;
  let time = 20;
  let lastFrame = 0;
  let lastDrawn = '';

  function follow(wanted: number[], seconds: number, isStill: boolean): number[] {
    const step = shown === null || isStill ? 1 : 1 - Math.exp(-10 * seconds);
    const before = shown ?? wanted;
    shown = wanted.map((value, index) => before[index]! + (value - before[index]!) * step);
    return shown;
  }

  function draw(now: number): void {
    if (isBroken) return;
    const { spot, moon, isStill } = read();
    const seconds = Math.min(Math.max(0, now - lastFrame) / 1_000, longestFrameSeconds);
    lastFrame = now;
    if (!isStill) time += seconds;

    const wanted = [spot.x, spot.y, spot.radius, spot.horizon, moon.shadow, moon.ending, moon.ending > 0 ? 1 : 0];
    const [x = 0, y = 0, radius = 0, horizon = 0, shadow = 0, ending = 0, crimsonPart = 0] = follow(wanted, seconds, isStill);

    const { width, height } = canvas;
    // With less motion, most pictures would be the same as the one before.
    const key = [x, y, radius, horizon, shadow, ending, crimsonPart, time, width, height].join();
    if (key === lastDrawn) return;
    lastDrawn = key;

    uniforms.size.value.set(width, height);
    uniforms.moon.value.set(x * width, (1 - y) * height, Math.min(radius * height, widestRadius * width));
    uniforms.horizon.value = (1 - horizon) * height;
    uniforms.shadow.value = shadow;
    uniforms.ending.value = ending;
    uniforms.crimsonPart.value = crimsonPart;
    uniforms.time.value = time;
    uniforms.onePixel.value = renderer.getPixelRatio();
    const halfDark = Math.min(1, Math.max(0, (shadow - 0.1) / 0.5));
    for (const { now: shade, all } of shades) shade.lerpColors(all[0]!, all[1]!, halfDark).lerp(all[2]!, crimsonPart);
    renderer.render(scene, camera);
  }

  const drawInTime = (now: number): void => {
    if (now - lastFrame >= shortestFrameMs) draw(now);
  };
  function resize(): void {
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
    draw(performance.now()); // at once, because a new size empties the canvas
  }
  const pauseWhenHidden = (): void => renderer.setAnimationLoop(document.hidden ? null : drawInTime);
  const lose = (): void => onDrawn(false);
  // Three.js listens first and gets everything ready again before this runs.
  function restore(): void {
    lastDrawn = '';
    draw(performance.now());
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
    uniforms.clouds.value.dispose();
    picture.geometry.dispose();
    material.dispose();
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
