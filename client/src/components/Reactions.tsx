import { useEffect, useId, useRef } from 'react';
import { useRoom } from '../room/useRoom.ts';
import { useIsStill } from '../scene/useMedia.ts';
import { placeBeside } from './popover.ts';
import { setHideReactions, useHideReactions, useIsWaitingToReact, waitAfterSending } from '../reactions/settings.ts';

/** How long a bubble shows. The room store takes it away after the same time. */
const shownMs = 3_000;
const fadeMs = 300;

/** The emoji to show now: everyone's, or only this player's own when they hid the others. */
function useShownReactions() {
  const { reactions, session } = useRoom();
  const isHidden = useHideReactions();
  return isHidden ? reactions.filter(({ playerId }) => playerId === session?.playerId) : reactions;
}

/** This player's own emoji while it shows. The button that sends them shows it too. */
export function useMyReaction() {
  const { session } = useRoom();
  return useShownReactions().find(({ playerId }) => playerId === session?.playerId) ?? null;
}

type ReactionButtonProps = {
  /** At the top right of the page, beside the sound button. */
  isFloating?: boolean;
  /** Where it shows, such as only from tablets up. */
  className?: string;
};

/**
 * A smiling face that opens the six emoji and "Hide reactions". While this player's own
 * emoji shows, the button shows it too, because the draft has no place with their name.
 */
export function ReactionButton({ isFloating = false, className = '' }: ReactionButtonProps) {
  const id = useId();
  const mine = useMyReaction();
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  return (
    <>
      <button
        ref={button}
        type="button"
        popoverTarget={id}
        aria-label="Reactions"
        className={`m-0 grid size-11 shrink-0 cursor-pointer place-items-center rounded-[3px] border border-line bg-card p-0 text-text hover:border-line-2 ${isFloating ? 'absolute top-3 right-[68px] z-10' : ''} ${className}`}
      >
        {mine ? (
          <span key={mine.id} aria-hidden className="text-[22px] leading-none">
            {mine.emoji}
          </span>
        ) : (
          <SmileIcon />
        )}
      </button>
      <div
        ref={panel}
        id={id}
        popover="auto"
        aria-label="Reactions"
        onBeforeToggle={(event) => placeBeside(event, button.current)}
        className="punched fixed inset-auto m-0 w-[min(280px,100vw-16px)] rounded-[3px] border border-line-2 bg-card px-5 pt-7 pb-4 text-text"
      >
        <h2 className="m-0 text-[20px]">Reactions</h2>
        <ReactionTray onSent={() => panel.current?.hidePopover()} />
      </div>
    </>
  );
}

/** The six emoji and "Hide reactions". Sending one closes the panel, and every tray waits 2 seconds. */
export function ReactionTray({ onSent }: { onSent: () => void }) {
  const { config, isConnected, sendReaction } = useRoom();
  const isHidden = useHideReactions();
  const isWaiting = useIsWaitingToReact();
  if (!config) return null;
  const { emoji: list, gapSeconds } = config.reactions;

  function send(emoji: string) {
    waitAfterSending(gapSeconds * 1_000);
    onSent();
    // A refusal only means it was too soon. Nothing else needs to know.
    void sendReaction(emoji);
  }

  return (
    <>
      <div role="group" aria-label="Send to everyone" className="mt-3 grid grid-cols-3 gap-2">
        {list.map((emoji) => (
          <button
            key={emoji}
            type="button"
            aria-label={`Send ${emoji}`}
            disabled={!isConnected || isWaiting}
            onClick={() => send(emoji)}
            className="m-0 grid h-11 cursor-pointer place-items-center rounded-[3px] border border-line bg-bg-2 p-0 text-[24px] leading-none not-disabled:hover:border-line-2 disabled:cursor-not-allowed"
          >
            {emoji}
          </button>
        ))}
      </div>
      <label className="mt-2 flex min-h-11 cursor-pointer items-center gap-3 font-bold">
        <input
          type="checkbox"
          checked={isHidden}
          onChange={(event) => setHideReactions(event.target.checked)}
          className="m-0 size-5 cursor-pointer accent-purple"
        />
        Hide reactions
      </label>
      <p className="m-0 text-[13px] leading-snug text-text-2">Only other players’, and only for you.</p>
    </>
  );
}

type ReactionBubblesProps = {
  /** The players whose emoji show here: one, or a team. */
  playerIds: string[];
  /** In a team's place, each bubble says who sent it. */
  withNames?: boolean;
  className?: string;
};

/**
 * Bubbles beside a name, for about 3 seconds. They take no height, so nothing moves. A screen
 * reader hears them once, from ReactionAnnouncer, so they are hidden from it here.
 */
export function ReactionBubbles({ playerIds, withNames = false, className = '' }: ReactionBubblesProps) {
  const { state, session } = useRoom();
  const shown = useShownReactions().filter(({ playerId }) => playerIds.includes(playerId));
  if (shown.length === 0) return null;
  const nameOf = (playerId: string) =>
    playerId === session?.playerId ? 'You' : (state?.players.find((player) => player.playerId === playerId)?.username ?? '');
  return (
    <span aria-hidden className={`pointer-events-none inline-flex shrink-0 gap-1 ${className}`}>
      {shown.map(({ id, playerId, emoji }) => (
        <Bubble key={id} emoji={emoji} name={withNames ? nameOf(playerId) : null} />
      ))}
    </span>
  );
}

function Bubble({ emoji, name }: { emoji: string; name: string | null }) {
  const bubble = useRef<HTMLSpanElement>(null);
  const isStill = useIsStill();
  useEffect(() => {
    const element = bubble.current;
    if (isStill || !element) return;
    // It pops up, then fades just before the room store takes it away.
    element.animate([{ transform: 'scale(0.4)', opacity: 0 }, { transform: 'scale(1.15)', opacity: 1, offset: 0.7 }, { transform: 'none', opacity: 1 }], {
      duration: 220,
      easing: 'ease-out',
    });
    element.animate([{ opacity: 1 }, { opacity: 0 }], { duration: fadeMs, delay: shownMs - fadeMs, fill: 'forwards' });
  }, [isStill]);
  return (
    <span
      ref={bubble}
      data-reaction={emoji}
      className="-my-1.5 inline-flex h-7 max-w-[9rem] items-center gap-1 rounded-full border border-line-2 bg-card px-1.5 text-[18px] leading-none text-text shadow-[0_2px_8px_var(--bg)]"
    >
      {name && <span className="min-w-0 truncate font-body text-[13px] font-bold">{name}</span>}
      {emoji}
    </span>
  );
}

/** Says "Kabir: 😂" to a screen reader, once for each emoji from someone else. */
export function ReactionAnnouncer() {
  const { state, session } = useRoom();
  const latest = useShownReactions()
    .filter(({ playerId }) => playerId !== session?.playerId)
    .at(-1);
  const name = state?.players.find(({ playerId }) => playerId === latest?.playerId)?.username;
  return (
    <p role="status" className="sr-only">
      {latest && name ? `${name}: ${latest.emoji}` : ''}
    </p>
  );
}

function SmileIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round">
      <circle cx="12" cy="12" r="9" />
      <path d="M8.5 14.5a4.5 4.5 0 0 0 7 0" />
      <path d="M9 9.5h.01M15 9.5h.01" strokeWidth={3} />
    </svg>
  );
}
