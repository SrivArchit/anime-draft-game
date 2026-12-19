// The crystal on the landing page, drawn with Three.js. Crystal.tsx loads this file.

import {
  BufferGeometry,
  Float32BufferAttribute,
  LinearSRGBColorSpace,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  Scene,
  Vector3,
  WebGLRenderer,
} from 'three';
import { keepDrawing, readColours } from './keepDrawing.ts';
import type { Drawing } from './useDrawing.ts';

const height = 1.3; // from the middle to a tip. From the middle to a side it is 1
const turnsPerSecond = 0.05;
/** The flat crystal in Crystal.tsx is drawn from this same side. */
const firstAngle = 1.87;

// A face has a dark edge, then a rim, then its middle. Three of the eight are purple,
// placed so that one shows from every side.
const purple = { rim: '--moon-shade', middle: '--purple' };
const light = { rim: '--line', middle: '--mute' };
const dark = { rim: '--mute', middle: '--card' };
const upperFaces = [purple, dark, purple, light];
const lowerFaces = [dark, purple, light, dark];
const corners = [new Vector3(1, 0, 0), new Vector3(0, 0, 1), new Vector3(-1, 0, 0), new Vector3(0, 0, -1)];

function makeFaces(): BufferGeometry {
  const places: number[] = [];
  const colours: number[] = [];

  /** A flat triangle, `size` times as big as its face. Later ones cover earlier ones. */
  function addTriangle(face: Vector3[], size: number, colourName: string): void {
    const middle = new Vector3().add(face[0]!).add(face[1]!).add(face[2]!).divideScalar(3);
    const colour = readColours(colourName, 1)[0]!;
    for (const corner of face) {
      places.push(...middle.clone().lerp(corner, size).toArray());
      colours.push(...colour.toArray());
    }
  }

  for (const [faces, tip] of [[upperFaces, height], [lowerFaces, -height]] as const) {
    faces.forEach(({ rim, middle }, index) => {
      const [left, right] = [corners[(index + 1) % 4]!, corners[index]!];
      // The order of the corners says which side is the outside. Three.js hides the others.
      const face = [new Vector3(0, tip, 0), ...(tip > 0 ? [left, right] : [right, left])];
      addTriangle(face, 1, '--bg');
      addTriangle(face, 0.93, rim);
      addTriangle(face, 0.6, middle);
    });
  }
  return new BufferGeometry()
    .setAttribute('position', new Float32BufferAttribute(places, 3))
    .setAttribute('color', new Float32BufferAttribute(colours, 3));
}

/** Draws until the signal says stop. The crystal turns, unless the player asked for less motion. */
export async function startCrystal(drawing: Drawing, readIsStill: () => boolean): Promise<void> {
  if (drawing.signal.aborted) return;
  const { canvas, context } = drawing;
  const renderer = new WebGLRenderer({ canvas, context });
  renderer.outputColorSpace = LinearSRGBColorSpace; // the colours stay as they are in styles.css
  const material = new MeshBasicMaterial({ vertexColors: true, depthTest: false, depthWrite: false });
  const crystal = new Mesh(makeFaces(), material);
  crystal.rotation.y = firstAngle;
  const camera = new PerspectiveCamera(26, 1 / 1.25, 0.1, 20); // the canvas is 1 wide and 1.25 tall
  camera.position.set(0, 1.5, 6);
  camera.lookAt(0, 0, 0);

  await keepDrawing(drawing, {
    renderer,
    scene: new Scene().add(crystal),
    camera,
    prepare(seconds) {
      if (readIsStill()) return false;
      crystal.rotation.y += seconds * turnsPerSecond * 2 * Math.PI;
      return true;
    },
    dispose() {
      crystal.geometry.dispose();
      material.dispose();
    },
  });
}
