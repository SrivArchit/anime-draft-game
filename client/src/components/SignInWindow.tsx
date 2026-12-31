import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { canSignInHere, checkFilled, checkNewName, checkNewPassword, checkRecoveryCode, useAccount } from '../account/useAccount.ts';
import { ActionButton } from './ActionButton.tsx';
import { Dialog, panelHeading, useOpenDialog } from './Dialog.tsx';
import { Divider } from './Divider.tsx';
import { GoogleButton } from './GoogleButton.tsx';
import { LinkButton } from './LinkButton.tsx';
import { linkStyle } from './linkStyle.ts';
import { Problem } from './Problem.tsx';
import { PasswordField, TextField } from './TextField.tsx';
import { useAccountAction } from './useAccountAction.ts';

type Step = 'google' | 'sign-in' | 'sign-up' | 'recover' | 'choose-name' | 'not-here';

type StepProps = {
  /** Typed once, and kept when the player goes from one form to another. */
  username: string;
  setUsername: (username: string) => void;
  goTo: (step: Step) => void;
  close: () => void;
};

const nameHint = 'Other players see it. You can’t change it later.';

/**
 * Signing in, making an account and choosing a new password. Where Google's button works, that
 * comes first and alone, because it needs no password and no code to remember. It is on the page
 * only while it is open, and closes once someone is signed in.
 */
export function SignInWindow({ onClose }: { onClose: () => void }) {
  const { account, googleClientId } = useAccount();
  const [step, setStep] = useState<Step>(!canSignInHere ? 'not-here' : googleClientId ? 'google' : 'sign-in');
  const [username, setUsername] = useState('');
  /** Google's answer, while a new player still has to choose a username. */
  const [credential, setCredential] = useState('');
  const ref = useOpenDialog(step);
  useEffect(() => void (account && ref.current?.close()), [account, ref]); // done: someone is signed in
  const close = () => ref.current?.close();
  const props: StepProps = { username, setUsername, goTo: setStep, close };
  function chooseName(newCredential: string) {
    setCredential(newCredential);
    setStep('choose-name');
  }
  return (
    <Dialog ref={ref} labelledBy="account-title" onClose={onClose}>
      {step === 'google' && <WithGoogle {...props} onNewGoogle={chooseName} />}
      {step === 'sign-in' && <SignIn {...props} />}
      {step === 'sign-up' && <SignUp {...props} />}
      {step === 'recover' && <Recover {...props} />}
      {step === 'choose-name' && <ChooseName {...props} credential={credential} />}
      {step === 'not-here' && <NotHere onClose={close} />}
    </Dialog>
  );
}

const Title = ({ children }: { children: ReactNode }) => (
  <h2 id="account-title" tabIndex={-1} className={panelHeading}>
    {children}
  </h2>
);

type FormProps = { problem: string | null; isRunning: boolean; label: string; runningLabel: string; onSubmit: () => void; children: ReactNode };

/** The fields, then what went wrong, then the main button. */
function Form({ problem, isRunning, label, runningLabel, onSubmit, children }: FormProps) {
  function submit(event: FormEvent) {
    event.preventDefault();
    onSubmit();
  }
  return (
    <form onSubmit={submit} noValidate>
      {children}
      <div className="text-[15px] text-highlight not-empty:mt-3">
        <Problem text={problem} />
      </div>
      <div className="mt-5 grid">
        <ActionButton type="submit">{isRunning ? runningLabel : label}</ActionButton>
      </div>
    </form>
  );
}

const Links = ({ children }: { children: ReactNode }) => <div className="mt-3 flex flex-wrap justify-between gap-x-6">{children}</div>;

/** At the bottom left of every step without another way out, as in the other windows. A phone has no Escape key. */
const Close = ({ close }: { close: () => void }) => (
  <LinkButton type="button" onClick={close}>
    Close
  </LinkButton>
);

/** Back to the first step, where there is one. */
function UseGoogle({ goTo }: { goTo: (step: Step) => void }) {
  const { googleClientId } = useAccount();
  if (!googleClientId) return null;
  return (
    <LinkButton type="button" onClick={() => goTo('google')}>
      Use Google instead
    </LinkButton>
  );
}

/** The privacy page opens in a tab of its own, so nothing that was typed here is lost. */
const NoAccountNeeded = () => (
  <p className="mt-2 text-[14px] leading-snug text-text-2">
    You don’t need an account to play. A name and a room code are enough. Read{' '}
    <a href="/privacy" target="_blank" className={linkStyle({ isInline: true })}>
      what the game saves
    </a>
    .
  </p>
);

/** The first step, on addresses where Google's button works. */
function WithGoogle({ goTo, close, onNewGoogle }: StepProps & { onNewGoogle: (credential: string) => void }) {
  const { signInWithGoogle } = useAccount();
  const { problem, run } = useAccountAction();
  async function signIn(credential: string) {
    let isNew = false;
    await run(async () => {
      const result = await signInWithGoogle(credential);
      isNew = !result.ok && result.code === 'NEEDS_USERNAME';
      return isNew ? { ok: true } : result; // not a problem: the next step asks for the name
    });
    if (isNew) onNewGoogle(credential);
  }
  return (
    <>
      <Title>Sign in</Title>
      <div className="mt-5">
        <GoogleButton onCredential={(credential) => void signIn(credential)} />
      </div>
      <div className="text-[15px] text-highlight not-empty:mt-2">
        <Problem text={problem} />
      </div>
      <p className="mt-3 text-[15px] leading-snug text-text-2">No password and no code to remember. The game keeps only an ID from Google, not your name, email or photo.</p>
      <Divider>or</Divider>
      <LinkButton type="button" onClick={() => goTo('sign-in')}>
        Use a username and password
      </LinkButton>
      <NoAccountNeeded />
      <Links>
        <Close close={close} />
      </Links>
    </>
  );
}

function SignIn({ username, setUsername, goTo, close }: StepProps) {
  const { signIn } = useAccount();
  const { problem, isRunning, run } = useAccountAction();
  const [password, setPassword] = useState('');
  const [missing, setMissing] = useState<{ name: string | null; password: string | null }>({ name: null, password: null });

  function submit() {
    const found = { name: checkFilled(username, 'username'), password: checkFilled(password, 'password') };
    setMissing(found);
    if (!found.name && !found.password) void run(() => signIn(username, password));
  }

  return (
    <>
      <Title>Sign in</Title>
      <Form problem={problem} isRunning={isRunning} label="Sign in" runningLabel="Signing in…" onSubmit={submit}>
        <TextField id="account-username" label="Username" problem={missing.name} value={username} onChange={setUsername} autoComplete="username" autoCapitalize="none" spellCheck={false} />
        <PasswordField id="account-password" label="Password" problem={missing.password} value={password} onChange={setPassword} autoComplete="current-password" />
      </Form>
      <Links>
        <LinkButton type="button" onClick={() => goTo('sign-up')}>
          Create an account
        </LinkButton>
        <LinkButton type="button" onClick={() => goTo('recover')}>
          Forgot your password?
        </LinkButton>
      </Links>
      <NoAccountNeeded />
      <Links>
        <Close close={close} />
        <UseGoogle goTo={goTo} />
      </Links>
    </>
  );
}

function SignUp({ username, setUsername, goTo, close }: StepProps) {
  const { signUp, googleClientId } = useAccount();
  const { problem, code, isRunning, run } = useAccountAction();
  const [password, setPassword] = useState('');
  const [wrong, setWrong] = useState<{ name: string | null; password: string | null }>({ name: null, password: null });
  // The server's answer stands next to the field it is about.
  const isAboutName = code === 'NAME_TAKEN';
  const isAboutPassword = code === 'WEAK_PASSWORD';

  function submit() {
    const found = { name: checkNewName(username), password: checkNewPassword(password) };
    setWrong(found);
    if (!found.name && !found.password) void run(() => signUp(username, password));
  }

  return (
    <>
      <Title>Create an account</Title>
      {googleClientId && (
        <p className="mt-3 text-[15px] leading-snug text-text-2">The game has no email address, so only the recovery code can replace a forgotten password. Google needs neither.</p>
      )}
      <Form problem={isAboutName || isAboutPassword ? null : problem} isRunning={isRunning} label="Create account" runningLabel="Creating…" onSubmit={submit}>
        <TextField id="account-username" label="Username" hint={nameHint} problem={wrong.name ?? (isAboutName ? problem : null)} value={username} onChange={setUsername} autoComplete="username" spellCheck={false} />
        <PasswordField id="account-new-password" label="Password" hint="At least 8 characters. A few random words are strong and easy to remember." problem={wrong.password ?? (isAboutPassword ? problem : null)} value={password} onChange={setPassword} autoComplete="new-password" />
      </Form>
      <Links>
        <Close close={close} />
        <LinkButton type="button" onClick={() => goTo('sign-in')}>
          I already have an account
        </LinkButton>
        <UseGoogle goTo={goTo} />
      </Links>
    </>
  );
}

/** After the first time with Google. */
function ChooseName({ username, setUsername, close, credential }: StepProps & { credential: string }) {
  const { signInWithGoogle } = useAccount();
  const { problem, code, isRunning, run } = useAccountAction();
  const [wrong, setWrong] = useState<string | null>(null);
  const isAboutName = code === 'NAME_TAKEN';

  function submit() {
    const found = checkNewName(username);
    setWrong(found);
    if (!found) void run(() => signInWithGoogle(credential, username));
  }

  return (
    <>
      <Title>Choose a username</Title>
      <p className="mt-3">Google has confirmed that it’s you. The game keeps nothing from it but an ID: not your real name, your email or your photo.</p>
      <Form problem={isAboutName ? null : problem} isRunning={isRunning} label="Create account" runningLabel="Creating…" onSubmit={submit}>
        <TextField id="account-username" label="Username" hint={nameHint} problem={wrong ?? (isAboutName ? problem : null)} value={username} onChange={setUsername} autoComplete="nickname" spellCheck={false} />
      </Form>
      <Links>
        <Close close={close} />
      </Links>
    </>
  );
}

function Recover({ username, setUsername, goTo }: StepProps) {
  const { recover, googleClientId } = useAccount();
  const { problem, code, isRunning, run } = useAccountAction();
  const [recoveryCode, setRecoveryCode] = useState('');
  const [password, setPassword] = useState('');
  const [wrong, setWrong] = useState<{ name: string | null; code: string | null; password: string | null }>({ name: null, code: null, password: null });
  const isAboutPassword = code === 'WEAK_PASSWORD';

  function submit() {
    const found = { name: checkFilled(username, 'username'), code: checkRecoveryCode(recoveryCode), password: checkNewPassword(password) };
    setWrong(found);
    if (!found.name && !found.code && !found.password) void run(() => recover(username, recoveryCode, password));
  }

  return (
    <>
      <Title>Choose a new password</Title>
      <p className="mt-3">Use the recovery code you saved when you made your account.</p>
      {/* Whoever knew the old password could have connected a Google account of their own. */}
      {googleClientId && <p className="mt-2 text-[15px] text-text-2">If Google was connected, this disconnects it. You can connect it again on your profile.</p>}
      <Form problem={isAboutPassword ? null : problem} isRunning={isRunning} label="Save new password" runningLabel="Saving…" onSubmit={submit}>
        <TextField id="account-username" label="Username" problem={wrong.name} value={username} onChange={setUsername} autoComplete="username" autoCapitalize="none" spellCheck={false} />
        <TextField id="account-code" label="Recovery code" problem={wrong.code} value={recoveryCode} onChange={setRecoveryCode} autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="K7MP-Q2AB-W4XY-Z9CD" />
        <PasswordField id="account-new-password" label="New password" hint="At least 8 characters." problem={wrong.password ?? (isAboutPassword ? problem : null)} value={password} onChange={setPassword} autoComplete="new-password" />
      </Form>
      <Links>
        <LinkButton type="button" onClick={() => goTo('sign-in')}>
          Back to sign in
        </LinkButton>
      </Links>
      <p className="mt-2 text-[14px] leading-snug text-text-2">Lost the code too? Ask the person who runs this game for a new one.</p>
    </>
  );
}

/** On a plain http address, such as the one for the same Wi-Fi. */
const NotHere = ({ onClose }: { onClose: () => void }) => (
  <>
    <Title>You can’t sign in here</Title>
    <p className="mt-3">This address isn’t encrypted, so others on the network could read your password. Ask your friend for a link that starts with https.</p>
    <p className="mt-3">You can still play as a guest: a name and a room code are enough.</p>
    <div className="mt-6 grid">
      <ActionButton type="button" onClick={onClose}>
        Got it
      </ActionButton>
    </div>
  </>
);
