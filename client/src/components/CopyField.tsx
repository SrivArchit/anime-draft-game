import { useId, useRef, useState } from 'react';
import { copyText } from '../room/useRoom.ts';

/** Shows a text with a Copy button. If the browser blocks copying, it selects the text instead. */
export function CopyField({ label, value }: { label: string; value: string }) {
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const [answer, setAnswer] = useState('');

  async function copy() {
    if (await copyText(value)) return setAnswer('Copied.');
    field.current?.focus();
    field.current?.setSelectionRange(0, value.length); // select() alone doesn't work on every iPhone
    setAnswer('Your browser blocked copying. The text is selected, so you can copy it yourself.');
  }

  return (
    <p>
      <label htmlFor={id}>{label}</label>{' '}
      <input id={id} ref={field} readOnly value={value} size={value.length} />{' '}
      <button type="button" onClick={() => void copy()} aria-label={`Copy ${label.toLowerCase()}`}>
        Copy
      </button>{' '}
      <span role="status">{answer}</span>
    </p>
  );
}
