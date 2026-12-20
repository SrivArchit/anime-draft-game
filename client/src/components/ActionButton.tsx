import type { ComponentProps } from 'react';

const looks = {
  main: 'border-0 bg-purple text-bg not-disabled:hover:bg-highlight',
  outlined: 'border-[1.5px] border-purple bg-transparent text-text not-disabled:hover:border-highlight not-disabled:hover:text-highlight',
};

type Props = ComponentProps<'button'> & {
  /** For the second choice next to a main button. */
  outlined?: boolean;
};

/** A main button. It takes everything that a normal <button> takes, such as onClick. */
export function ActionButton({ outlined = false, ...props }: Props) {
  return (
    <button
      {...props}
      className={`m-0 h-12 cursor-pointer rounded-[3px] px-4 py-0 font-bold not-disabled:active:translate-y-0.5 disabled:cursor-not-allowed ${outlined ? looks.outlined : looks.main}`}
    />
  );
}
