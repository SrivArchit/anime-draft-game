/** An error text. role="alert" makes a screen reader say it at once. */
export function Problem({ text, id }: { text: string | null; id?: string }) {
  return text === null ? null : (
    <p role="alert" id={id}>
      {text}
    </p>
  );
}

/** What is wrong with the field above it. When it moves into view, the margins bring the field along. */
export const FieldProblem = ({ id, text }: { id: string; text: string | null }) => (
  <div className="text-[15px] text-highlight not-empty:mt-2 *:scroll-mt-20 *:scroll-mb-3">
    <Problem id={`${id}-problem`} text={text} />
  </div>
);
