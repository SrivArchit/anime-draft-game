// Google's own button. Google draws it, in a frame that this page can't look into, and gives
// back an ID token, which only the server can check. The script is fetched from Google only
// when a button is about to show, so nobody who never signs in talks to Google.

type Answer = { credential: string; state?: string };
type GoogleId = {
  initialize: (options: { client_id: string; callback: (answer: Answer) => void }) => void;
  renderButton: (holder: HTMLElement, options: Record<string, string | number>) => void;
};
type WindowWithGoogle = Window & { google?: { accounts?: { id?: GoogleId } } };

const scriptAddress = 'https://accounts.google.com/gsi/client';

let ready: Promise<GoogleId> | null = null;
/** Who gets the answer, by the button that was pressed. Two can be on the page at once. */
const receivers = new Map<string, (credential: string) => void>();
let buttonCount = 0;

/** Without the name of the button, it was the newest one: that is in front of the others. */
const findReceiver = (state = '') => receivers.get(state) ?? [...receivers.values()].at(-1);

function loadGoogle(clientId: string): Promise<GoogleId> {
  ready ??= new Promise<GoogleId>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = scriptAddress;
    script.async = true;
    script.onerror = () => reject(new Error('Google’s script didn’t load.'));
    script.onload = () => {
      const id = (window as WindowWithGoogle).google?.accounts?.id;
      if (!id) return reject(new Error('Google’s script has no button.'));
      // Google wants this only once on a page.
      id.initialize({ client_id: clientId, callback: ({ credential, state }) => findReceiver(state)?.(credential) });
      resolve(id);
    };
    document.head.append(script);
  });
  // The next button tries again, such as after the network came back.
  ready.catch(() => (ready = null));
  return ready;
}

export type GoogleButtonText = 'signin_with' | 'signup_with' | 'continue_with';

/** Draws the button into the holder. Returns how to stop listening to it. */
export async function drawGoogleButton(
  holder: HTMLElement,
  { clientId, text, onCredential }: { clientId: string; text: GoogleButtonText; onCredential: (credential: string) => void },
): Promise<() => void> {
  const id = await loadGoogle(clientId);
  buttonCount += 1;
  const state = `button-${buttonCount}`;
  receivers.set(state, onCredential);
  holder.replaceChildren();
  // Google allows 200 to 400 pixels.
  const width = Math.round(Math.min(400, Math.max(200, holder.clientWidth)));
  id.renderButton(holder, { type: 'standard', theme: 'filled_black', size: 'large', shape: 'rectangular', logo_alignment: 'center', text, width, state });
  return () => void receivers.delete(state);
}
