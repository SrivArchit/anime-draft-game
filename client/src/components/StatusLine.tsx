import type { RoomState } from '@anime-draft/shared';
import type { CSSProperties, RefObject } from 'react';
import { useRoom } from '../room/useRoom.ts';
import { lastSeconds, megaMoon } from '../scene/moon.ts';
import { findLeaveWarning, LeaveButton } from './LeaveButton.tsx';
import { SoundAndReactions } from './SoundAndReactions.tsx';
import { WinNotice } from './WinNotice.tsx';

/** The square for the moon, from the numbers that moon.ts puts the moon in. */
const moonSizes: CSSProperties & Record<'--box' | '--box-tablet' | '--box-short', string> = {
  '--box': `${megaMoon.phone.box}px`,
  '--box-tablet': `${megaMoon.tablet.box}px`,
  '--box-short': `${megaMoon.sideways.box}px`,
};

type StatusLineProps = {
  state: RoomState;
  myId: string;
  /** What a screen reader calls it. */
  label: string;
  /** One quiet line over the title, such as "Round 3 of 10". */
  above?: string;
  title: string;
  /** What to do or wait for. */
  text: string;
  /** Null when nothing is timed. */
  seconds: number | null;
  isPaused: boolean;
  /** The focus comes here when buttons go away with their turn. */
  heading: RefObject<HTMLHeadingElement | null>;
};

// With a title that long, "Leave match" has no room on a tablet under 768px.
const narrowOnly = '[@media(620px<=width<768px)]:inline';
const wideOnly = '[@media(width<768px)]:hidden';

/** With a line above it the title gets one line, so it shrinks a little where that is narrow. */
const fluidTitle = 'line-clamp-1 text-[max(14px,min(16px,10cqw))] tablet:text-[max(14px,min(28px,9.6cqw))]';

/**
 * What happens now and how long it still takes, in a Mega draft and a Bid war. Below a
 * laptop's width it is the line at the top of the page, with the moon in a square at its
 * left end (see megaMoon in moon.ts). On a laptop it is a panel on the right, like the
 * draft's, and the moon is behind the cards.
 */
export function StatusLine({ state, myId, label, above, title, text, seconds, isPaused, heading }: StatusLineProps) {
  const { isConnected } = useRoom();
  const isEnding = isConnected && seconds !== null && seconds <= lastSeconds;
  return (
    <section aria-label={label} style={moonSizes} className="flex h-(--box) tablet:h-(--box-tablet) short:h-(--box-short) desktop:h-auto">
      {/* The moon shows through this square. On a laptop it is behind the chosen card. */}
      <div aria-hidden className="w-(--box) shrink-0 tablet:w-(--box-tablet) short:w-(--box-short) desktop:hidden" />
      <div
        className={`flex min-w-0 flex-1 items-center gap-x-3 pr-1 pl-3 tablet:gap-x-5 tablet:px-5 short:gap-x-2 short:px-2 desktop:flex-col desktop:items-stretch desktop:gap-y-3 desktop:px-5 desktop:pt-4 desktop:pb-3 ${isEnding ? 'bg-crimson' : 'bg-card'}`}
      >
        <div role="status" className={`min-w-0 flex-1 py-1.5 ${above ? '[container-type:inline-size] tablet:py-1' : 'tablet:py-3'} short:py-1 desktop:py-0`}>
          {above && <p className="m-0 short:hidden truncate text-[13px] leading-tight text-text-2 desktop:text-[14px]">{above}</p>}
          <h2
            ref={heading}
            tabIndex={-1}
            className={`m-0 leading-[1.1] wrap-anywhere short:line-clamp-1 short:text-[15px] ${above ? fluidTitle : 'line-clamp-2 text-[16px] tablet:text-[28px]'}`}
          >
            {above && <span className="hidden short:inline">{above} · </span>}
            {title}
          </h2>
          <p className="mt-0.5 line-clamp-2 text-[14px] leading-tight tablet:mt-1.5 tablet:text-[16px] short:line-clamp-1 short:text-[13px] desktop:mt-1 desktop:min-h-[2lh] desktop:text-[16px]">
            <WinNotice state={state} />
            {text}
          </p>
        </div>
        {/* On a laptop the buttons go under the seconds when the panel is too narrow for both. */}
        <div className="flex shrink-0 items-center gap-x-3 tablet:gap-x-5 short:gap-x-2 desktop:flex-wrap desktop:items-end desktop:justify-between desktop:gap-x-4">
          {/* Without a connection, the page can't know the time. */}
          {isConnected && seconds !== null && (
            <p role="timer" className="text-center text-[13px] leading-tight desktop:text-left desktop:text-[14px]">
              <span className="block font-display text-[30px] leading-none tablet:text-[56px] short:text-[26px] desktop:inline desktop:text-[88px]">{seconds}</span>
              {isPaused ? <span className="block desktop:inline"> Paused</span> : <span className="sr-only desktop:not-sr-only"> seconds left</span>}
            </p>
          )}
          <div className={`flex flex-col items-center tablet:flex-row tablet:gap-3 short:flex-row short:gap-2 desktop:gap-3 ${isEnding ? '[&>button]:text-text' : ''}`}>
            {/* "Leave match" where there is room: on a tablet held upright and on a laptop. */}
            <LeaveButton
              label={
                <span className="block text-center">
                  <span className={`tablet:hidden short:inline ${above ? narrowOnly : ''}`}>Leave</span>
                  <span className={`max-tablet:hidden short:hidden ${above ? wideOnly : ''}`}>Leave match</span>
                </span>
              }
              warning={findLeaveWarning(state, myId)}
            />
            <SoundAndReactions />
          </div>
        </div>
      </div>
    </section>
  );
}
