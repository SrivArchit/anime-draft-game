import type { ComponentProps } from 'react';

/** A quieter button that looks like a link. It takes everything that a normal <button> takes. */
export function LinkButton(props: ComponentProps<'button'>) {
  return (
    <button
      {...props}
      className="m-0 min-h-8 cursor-pointer border-0 bg-transparent p-0 font-bold text-highlight underline decoration-2 underline-offset-4 not-disabled:hover:text-text disabled:cursor-not-allowed max-tablet:min-h-11 pointer-coarse:min-h-11 max-tablet:text-[min(15px,3.75vw)]"
    />
  );
}
