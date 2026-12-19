const corner = (index: number): string => {
  const angle = ((index + 0.5) * Math.PI) / 4;
  return `${(50 + 46 * Math.sin(angle)).toFixed(1)},${(50 - 46 * Math.cos(angle)).toFixed(1)}`;
};
// Always eight faces, whatever the number of attributes: five charcoal and three purple.
const colours = ['fill-purple', 'fill-mute', 'fill-line', 'fill-purple', 'fill-mute', 'fill-card', 'fill-purple', 'fill-line'];

/** The small flat logo. Only decoration. */
export function Octagon({ isFilled = false, className }: { isFilled?: boolean; className?: string }) {
  return (
    <svg viewBox="0 0 100 100" aria-hidden className={className}>
      {colours.map((colour, index) => (
        <polygon
          key={index}
          points={`50,50 ${corner(index)} ${corner(index + 1)}`}
          strokeLinejoin="round"
          className={isFilled ? `${colour} stroke-bg stroke-4` : 'fill-none stroke-line-2 stroke-3'}
        />
      ))}
    </svg>
  );
}
