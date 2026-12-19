import type { CSSProperties } from 'react';
import { useSpot } from '../scene/useSpot.ts';
import { Octagon } from './Octagon.tsx';

/** From the lowest card to the top one. `shift` is to the right, in parts of the moon's radius. */
const cards = [
  { shift: 0.1, angle: 11 },
  { shift: 0.01, angle: 4 },
  { shift: -0.08, angle: -4 },
];

/** The lobby's decoration: a face-down deck in front of the moon. --unit is the moon's radius. */
export function Deck() {
  const { x, y, radius } = useSpot('lobby');
  const place: CSSProperties & Record<'--unit', string> = {
    '--unit': `${radius * 100}svh`,
    left: `${x * 100}%`,
    top: `${y * 100}svh`,
  };
  return (
    // Clipped, because while a window is being resized the deck can stick out for a moment.
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-clip">
      <div className="absolute" style={place}>
        {cards.map(({ shift, angle }) => (
          <div
            key={angle}
            className="absolute flex h-[calc(var(--unit)*1.69)] w-[calc(var(--unit)*1.14)] border border-line-2 bg-card p-[calc(var(--unit)*0.07)]"
            style={{ transform: `translate(-50%, -50%) translateX(calc(var(--unit) * ${shift})) rotate(${angle}deg)` }}
          >
            <div className="grid flex-1 place-items-center border border-line-2 bg-bg-2">
              <Octagon isFilled className="w-[62%]" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
