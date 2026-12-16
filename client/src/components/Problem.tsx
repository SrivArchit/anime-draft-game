/** An error text. role="alert" makes a screen reader say it at once. */
export function Problem({ text, id }: { text: string | null; id?: string }) {
  return text === null ? null : (
    <p role="alert" id={id}>
      {text}
    </p>
  );
}
