/** How a link looks, for a button (LinkButton) and for a real link to another page. */
export function linkStyle({ isInline = false, reachesDown = false } = {}): string {
  const height = isInline
    ? `relative after:absolute after:inset-x-0 after:h-11 after:content-[''] ${reachesDown ? 'after:-bottom-5' : 'after:-bottom-2'}`
    : 'min-h-8 text-left max-tablet:min-h-11 max-tablet:min-w-11 pointer-coarse:min-h-11 pointer-coarse:min-w-11';
  return `m-0 cursor-pointer border-0 bg-transparent p-0 font-bold text-highlight underline decoration-2 underline-offset-4 not-disabled:hover:text-text disabled:cursor-not-allowed max-tablet:text-[min(15px,3.75vw)] ${height}`;
}
