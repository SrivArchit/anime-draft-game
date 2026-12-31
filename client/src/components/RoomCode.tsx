import { useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { copyText, inviteLink, isLinkOnlyForThisComputer } from '../room/useRoom.ts';
import { LeaveButton } from './LeaveButton.tsx';
import { LinkButton } from './LinkButton.tsx';
import { NoticeText } from './NoticeText.tsx';

type Copied = { what: 'code' | 'link'; worked: boolean };

/** The huge room code, with the ways to share it and to leave. Below it is one line for news. */
export function RoomCode({ code }: { code: string }) {
  const link = inviteLink(code);
  const codeField = useRef<HTMLInputElement>(null);
  const linkField = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState<Copied | null>(null);

  async function copy(what: Copied['what']) {
    const text = what === 'code' ? code : link;
    const worked = await copyText(text);
    // The link's field appears only now. flushSync puts it on the page at once, so it can be selected.
    flushSync(() => setCopied({ what, worked }));
    if (worked) return;
    const field = what === 'code' ? codeField.current : linkField.current;
    field?.focus();
    field?.setSelectionRange(0, text.length); // select() alone doesn't work on every iPhone
  }

  return (
    <div className="[container-type:inline-size]">
      <div className="flex flex-wrap items-end justify-between gap-x-5 tablet:flex-nowrap">
        <div className="w-full">
          <label htmlFor="room-code" className="text-text-2">
            Room code
          </label>
          {/* The widest code, WWWWWW, is 6.6 times as wide as its letters are tall. Browsers keep a
              field taller than its letters, so on a laptop it moves up into that empty space, or the
              lobby wouldn't fit a low window. */}
          <input
            id="room-code"
            ref={codeField}
            readOnly
            value={code}
            className="m-0 block w-full border-0 bg-transparent p-0 font-display text-[calc(100cqw/6.6)] leading-none tablet:text-[min(92px,calc((100cqw-150px)/6.6))] desktop:-mt-[0.3em] desktop:[@media(height<800px)]:text-[min(80px,calc((100cqw-150px)/6.6))]"
          />
        </div>
        <div className="flex gap-x-3 max-tablet:w-full max-tablet:justify-between tablet:shrink-0 tablet:flex-col tablet:items-start">
          <LinkButton type="button" onClick={() => void copy('code')}>
            Copy room code
          </LinkButton>
          <LinkButton type="button" onClick={() => void copy('link')}>
            Copy invite link
          </LinkButton>
          <LeaveButton label="Leave room" />
        </div>
      </div>

      {/* The space is always there, so nothing moves when the answer comes. */}
      <div className="mt-1 flex min-h-6 flex-wrap gap-x-3 text-[15px] text-text-2">
        <span role="status" className="text-text empty:-mr-3">
          {copied && describe(copied)}
        </span>
        {isLinkOnlyForThisComputer && <p>The invite link only works on this computer.</p>}
        <NoticeText />
      </div>
      {copied?.what === 'link' && !copied.worked && (
        <input ref={linkField} readOnly value={link} aria-label="Invite link" className="mt-1 mb-2 h-11 w-full bg-bg-2" />
      )}
    </div>
  );
}

function describe({ what, worked }: Copied): string {
  if (!worked) return 'Your browser blocked copying. The text is selected, so you can copy it yourself.';
  return what === 'code' ? 'Room code copied.' : 'Invite link copied.';
}
