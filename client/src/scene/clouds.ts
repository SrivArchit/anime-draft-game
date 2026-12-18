import { CanvasTexture, RepeatWrapping } from 'three';

const width = 2048;
const height = 768;

/**
 * Painted clouds, made once and then only moved. Every puff is a flat circle with a
 * flat shadow. The colours here aren't seen: green says where there is cloud, and red
 * how much light it gets. The shader turns them into the colours from styles.css.
 */
export function paintClouds(): CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  // This setting paints without the graphics card. With it, the page froze for half a
  // second while the finished clouds were copied.
  const pen = canvas.getContext('2d', { willReadFrequently: true });
  if (!pen) throw new Error('This browser gave no 2D canvas.');

  // Always the same numbers in the same order, so the clouds look the same everywhere.
  let seed = 11;
  const random = () => (seed = (seed * 16_807) % 2_147_483_647) / 2_147_483_647;
  // The right edge continues at the left one, so everything is drawn on both sides too.
  const sides = [-width, 0, width];

  pen.fillStyle = '#000';
  pen.fillRect(0, 0, width, height);

  function puff(x: number, y: number, size: number): void {
    for (const side of sides) {
      const middle = x + side;
      if (middle < -size * 2 || middle > width + size * 2) continue;
      pen!.save();
      pen!.beginPath();
      pen!.arc(middle, y, size, 0, 7);
      pen!.fillStyle = 'rgb(128,255,0)';
      pen!.fill();
      pen!.clip();
      pen!.beginPath();
      pen!.arc(middle - size * 0.2, y - size * 0.27, size * 0.95, 0, 7);
      pen!.fillStyle = 'rgb(255,255,0)';
      pen!.fill();
      pen!.restore();
    }
  }

  /** A tall cloud: narrow at the top and wide at the bottom. */
  function tower(middle: number, halfWidth: number, tall: number): void {
    const rows = Math.round(tall / 46);
    const halfAt = (part: number) => halfWidth * (0.14 + 0.86 * part ** 0.75);
    pen!.fillStyle = 'rgb(255,255,0)';
    for (let row = 1; row <= rows; row++) {
      const half = halfAt(row / rows) * 0.8;
      for (const side of sides) {
        pen!.fillRect(middle + side - half, height - tall + (tall * row) / rows - 10, half * 2, tall / rows + 40);
      }
    }
    for (let row = 0; row <= rows; row++) {
      const part = row / rows;
      const half = halfAt(part);
      const puffs = Math.max(1, Math.round(half / 58));
      for (let i = 0; i <= puffs; i++) {
        const size = (38 + random() * 34) * (0.72 + 0.62 * part);
        const x = middle + ((i / puffs) * 2 - 1) * half + (random() - 0.5) * 34;
        const y = height - tall + tall * part + (random() - 0.5) * 26 + Math.abs(i / puffs - 0.5) * 46;
        puff(x, y, size);
      }
    }
  }

  for (let i = 0; i < 26; i++) puff((i / 26) * width, height - 14 - random() * 46, 44 + random() * 40);
  tower(330, 210, 520);
  tower(560, 190, 270);
  tower(150, 170, 250);
  tower(930, 170, 120);
  tower(1180, 150, 90);
  tower(1480, 190, 260);
  tower(1740, 230, 600);
  tower(1960, 170, 300);

  // A dark edge along the bottom.
  pen.globalCompositeOperation = 'multiply';
  pen.fillStyle = 'rgb(90,255,0)';
  for (let i = 0; i < 70; i++) {
    const size = 30 + random() * 46;
    const y = height - 6 - random() * 34;
    for (const side of sides) {
      pen.beginPath();
      pen.ellipse((i / 70) * width + side, y, size * 1.6, size * 0.7, 0, 0, 7);
      pen.fill();
    }
  }

  const texture = new CanvasTexture(canvas);
  texture.wrapS = RepeatWrapping;
  texture.anisotropy = 4;
  return texture;
}
