import { useEffect, useRef } from 'react';
import { useDrawing } from './useDrawing.ts';
import { useIsStill } from './useMedia.ts';

/** The crystal logo. It turns slowly. Where WebGL is missing, a flat one stands still. */
export function Crystal() {
  const isStill = useIsStill();
  const newestIsStill = useRef(isStill);
  useEffect(() => {
    newestIsStill.current = isStill;
  }, [isStill]);

  const { canvas, isDrawn } = useDrawing(true, async (drawing) => {
    const { startCrystal } = await import('./drawCrystal.ts');
    await startCrystal(drawing, () => newestIsStill.current);
  });

  return (
    <div className="relative aspect-[1/1.25] w-full">
      {!isDrawn && <FlatCrystal />}
      <canvas ref={canvas} data-crystal className={`absolute inset-0 size-full ${isDrawn ? '' : 'invisible'}`} />
    </div>
  );
}

// The corners that show from the side where drawCrystal.ts begins.
const [top, left, front, right, bottom] = [[50, 4.3], [6.1, 65.8], [65.2, 74.4], [90, 59.5], [50, 115]] as const;
const flatFaces = [
  { corners: [top, left, front], rim: 'fill-(--moon-shade)', middle: 'fill-purple' },
  { corners: [top, front, right], rim: 'fill-mute', middle: 'fill-card' },
  { corners: [bottom, left, front], rim: 'fill-line', middle: 'fill-mute' },
  { corners: [bottom, front, right], rim: 'fill-(--moon-shade)', middle: 'fill-purple' },
];

/** The corners of a smaller triangle in the middle of a face. */
function shrink(corners: (readonly [number, number])[], size: number): string {
  const middle = [0, 1].map((axis) => corners.reduce((sum, corner) => sum + corner[axis]!, 0) / 3);
  return corners.map((corner) => corner.map((value, axis) => middle[axis]! + (value - middle[axis]!) * size).join()).join(' ');
}

function FlatCrystal() {
  return (
    <svg viewBox="0 0 100 125" className="absolute inset-0 size-full">
      {flatFaces.map(({ corners, rim, middle }, index) => (
        <g key={index}>
          <polygon points={shrink(corners, 1)} className="fill-bg" />
          <polygon points={shrink(corners, 0.93)} className={rim} />
          <polygon points={shrink(corners, 0.6)} className={middle} />
        </g>
      ))}
    </svg>
  );
}
