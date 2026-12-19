import { useEffect, useState } from 'react';
import { widestRadius, type Moon, type Spot } from './moon.ts';

/** A flat moon for browsers that can't draw the sky. It also shows while the sky loads. */
export function CssMoon({ spot, readMoon }: { spot: Spot; readMoon: () => Moon }) {
  const [, redraw] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => redraw((count) => count + 1), 100);
    return () => clearInterval(timer);
  }, []);

  const { shadow, ending } = readMoon();
  const lit = 1 - shadow;
  return (
    // It ends at the horizon, where the sea hides the lower part of the painted moon.
    <div className="absolute inset-x-0 top-0 overflow-hidden" style={{ height: `${spot.horizon * 100}%` }}>
      <div
        data-moon={shadow.toFixed(3)}
        className="absolute aspect-square -translate-1/2"
        style={{
          left: `${spot.x * 100}%`,
          top: `${spot.y * 100}cqh`,
          width: `min(${spot.radius * 200}cqh, ${widestRadius * 200}cqw)`,
        }}
      >
        <div className="absolute -inset-[8.5%] rounded-full bg-bg-2" />
        <div className={`absolute -inset-[4%] rounded-full bg-crimson transition-opacity duration-200 ${ending > 0 ? '' : 'opacity-0'}`} />
        <div className="relative size-full overflow-hidden rounded-full bg-[linear-gradient(-26.6deg,var(--moon-shade)_55.3%,var(--purple)_55.3%)]">
          <div
            className="size-full rounded-full bg-bg transition-transform duration-100 ease-linear"
            style={{ transform: `translate(${lit * -103}%, ${lit * -8}%) scale(1.015)` }}
          />
        </div>
      </div>
    </div>
  );
}
