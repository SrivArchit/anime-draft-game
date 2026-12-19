import type { ComponentProps } from 'react';

/** A main button. It takes everything that a normal <button> takes, such as onClick. */
export function ActionButton(props: ComponentProps<'button'>) {
  return (
    <button
      {...props}
      className="m-0 h-12 cursor-pointer rounded-[3px] border-0 bg-purple px-4 py-0 font-bold text-bg not-disabled:hover:bg-highlight not-disabled:active:translate-y-0.5 disabled:cursor-not-allowed"
    />
  );
}
