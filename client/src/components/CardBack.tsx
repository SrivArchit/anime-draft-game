import type { CSSProperties } from 'react';

/** The back of every card: dark, with a small moon. The box gets its size from `className`. */
export function CardBack({ className, style }: { className: string; style?: CSSProperties }) {
  return (
    <div className={`grid place-items-center border border-line-2 bg-card ${className}`} style={style}>
      <div className="aspect-square w-[26%] rounded-full bg-purple" />
    </div>
  );
}
