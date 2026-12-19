import type { CSSProperties } from 'react';
import { useRoom } from '../room/useRoom.ts';
import { Crystal } from '../scene/Crystal.tsx';
import { useSpot } from '../scene/useSpot.ts';

/** In degrees. With more cards the fan opens wider, and then the cards get narrower. */
const widestStep = 20.6;
const widestFan = 162;

/**
 * The landing page's decoration: one card for each attribute around the moon, and the
 * crystal in front of it. Every size is a multiple of --unit, which is the moon's radius.
 */
export function CardFan() {
  const { config } = useRoom();
  const spot = useSpot('landing');
  const attributes = config?.attributes ?? [];
  const step = Math.min(widestStep, widestFan / Math.max(1, attributes.length - 1));
  // Just narrow enough that a card never covers the name on the one before it.
  const cardWidth = 3.1 * Math.tan((step * Math.PI) / 360);

  const place: CSSProperties & Record<'--unit', string> = {
    '--unit': `min(${spot.radius * 100}svh, 27vw)`,
    left: `${spot.x * 100}%`,
    top: `${spot.y * 100}svh`,
  };
  return (
    <div aria-hidden className="pointer-events-none absolute" style={place}>
      {attributes.map(({ key, name, kanji }, index) => {
        const angle = (index - (attributes.length - 1) / 2) * step;
        return (
          <div
            key={key}
            className="punched absolute flex origin-top flex-col items-center border border-line-2 bg-card pt-[calc(var(--unit)*0.13)]"
            style={{
              width: `calc(var(--unit) * ${cardWidth})`,
              left: `calc(var(--unit) * ${cardWidth / -2})`,
              height: 'calc(var(--unit) * 0.72)',
              transform: `rotate(${angle}deg) translateY(calc(var(--unit) * -1.76))`,
            }}
          >
            {/* A long name takes two lines. Phones show only the kanji: the names would be too small to read. */}
            <span
              className="text-center font-display leading-tight max-tablet:hidden"
              style={{ fontSize: `max(13px, calc(var(--unit) * ${cardWidth * 0.15}))` }}
            >
              {name}
            </span>
            <span className="my-auto font-display text-[calc(var(--unit)*0.27)] leading-none text-highlight">{kanji}</span>
          </div>
        );
      })}
      <div className="absolute w-[calc(var(--unit)*0.86)] -translate-x-1/2 -translate-y-[68%]">
        <Crystal />
      </div>
    </div>
  );
}
