import { useEffect, useRef, useState } from 'react';
import { drawGoogleButton, useAccount } from '../account/useAccount.ts';

/** Google draws the button itself. Nothing shows on an address where it can't work. */
export function GoogleButton({ onCredential }: { onCredential: (credential: string) => void }) {
  const { googleClientId } = useAccount();
  const holder = useRef<HTMLDivElement>(null);
  const [hasFailed, setHasFailed] = useState(false);
  // Google keeps the first function it gets, so this one always calls the newest.
  const newest = useRef(onCredential);
  useEffect(() => void (newest.current = onCredential));

  useEffect(() => {
    if (!googleClientId || !holder.current) return;
    let isOpen = true;
    let stop = () => {};
    drawGoogleButton(holder.current, { clientId: googleClientId, onCredential: (credential) => newest.current(credential) }).then(
      (stopListening) => (isOpen ? (stop = stopListening) : stopListening()),
      () => void (isOpen && setHasFailed(true)),
    );
    return () => {
      isOpen = false;
      stop();
    };
  }, [googleClientId]);

  if (!googleClientId) return null;
  return (
    <div className="min-h-11">
      {hasFailed && <p className="text-[15px] text-text-2">Google’s button didn’t load. Check your connection, then open this again.</p>}
      {/* Google's frame is light. Inside our dark page, the browser would paint a white background behind it. */}
      <div ref={holder} data-google className="flex justify-center scheme-light" />
    </div>
  );
}
