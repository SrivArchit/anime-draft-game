import { useId, useRef } from 'react';
import { changeSoundSettings, playButtonSound, useSoundSettings } from '../sound/useSounds.ts';
import { placeBeside } from './popover.ts';
import { ReactionTray, useMyReaction } from './Reactions.tsx';

type SoundButtonProps = {
  /** Over the page, at its top right. Every page but the draft, which has it in its status panel. */
  isFloating?: boolean;
  /** A Mega draft on a phone has no room for the reactions button, so its emoji are in here, at the top. */
  withReactions?: boolean;
};

/**
 * A speaker that opens the sound settings: Music volume, Effects volume and Mute. The
 * browser remembers them. The settings are a popover, so Escape, a click outside and
 * Tab all work the way they do everywhere.
 */
export function SoundButton({ isFloating = false, withReactions = false }: SoundButtonProps) {
  const id = useId();
  const { music, effects, muted } = useSoundSettings();
  const button = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const isSilent = muted || (music === 0 && effects === 0);
  const name = withReactions ? 'Sound and reactions' : 'Sound';
  // With the emoji in here, the button shows the one this player just sent, as the reactions button does.
  const mine = useMyReaction();
  const sent = withReactions ? mine : null;

  return (
    <>
      <button
        ref={button}
        type="button"
        popoverTarget={id}
        aria-label={isSilent ? `${name}, ${withReactions ? 'sound ' : ''}off` : name}
        className={`m-0 grid size-11 shrink-0 cursor-pointer place-items-center rounded-[3px] border border-line bg-card p-0 text-text hover:border-line-2 ${isFloating ? 'absolute top-3 right-3 z-10' : ''}`}
      >
        {sent ? (
          <span key={sent.id} aria-hidden className="text-[22px] leading-none">
            {sent.emoji}
          </span>
        ) : (
          <SpeakerIcon isSilent={isSilent} />
        )}
      </button>
      <div
        ref={panel}
        id={id}
        popover="auto"
        aria-label={name}
        onBeforeToggle={(event) => placeBeside(event, button.current)}
        className="punched fixed inset-auto m-0 w-[min(280px,100vw-16px)] rounded-[3px] border border-line-2 bg-card px-5 pt-7 pb-4 text-text"
      >
        {withReactions && (
          <>
            <h2 className="m-0 text-[20px]">Reactions</h2>
            <ReactionTray onSent={() => panel.current?.hidePopover()} />
            <hr className="mt-3 mb-4 border-0 border-t border-line" />
          </>
        )}
        <h2 className="m-0 text-[20px]">Sound</h2>
        <Volume label="Music" value={music} isOff={muted} onChange={(value) => changeSoundSettings({ music: value })} />
        <Volume
          label="Effects"
          value={effects}
          isOff={muted}
          onChange={(value) => changeSoundSettings({ effects: value })}
          // So the player hears the new level, once they let go.
          onDone={playButtonSound}
        />
        <label className="mt-2 flex min-h-11 cursor-pointer items-center gap-3 font-bold">
          <input
            type="checkbox"
            checked={muted}
            onChange={(event) => changeSoundSettings({ muted: event.target.checked })}
            className="m-0 size-5 cursor-pointer accent-purple"
          />
          Mute all sound
        </label>
      </div>
    </>
  );
}

type VolumeProps = {
  label: string;
  value: number;
  isOff: boolean;
  onChange: (value: number) => void;
  onDone?: () => void;
};

function Volume({ label, value, isOff, onChange, onDone }: VolumeProps) {
  const id = useId();
  return (
    <div className="mt-3">
      <div className="flex justify-between">
        <label htmlFor={id} className="font-bold">
          {label}
        </label>
        <span aria-hidden className="text-text-2">
          {value}%
        </span>
      </div>
      <input
        id={id}
        type="range"
        min={0}
        max={100}
        step={5}
        value={value}
        aria-valuetext={isOff ? `${value}%, muted` : `${value}%`}
        onChange={(event) => onChange(Number(event.target.value))}
        onPointerUp={onDone}
        onKeyUp={(event) => event.key.startsWith('Arrow') && onDone?.()}
        className={`m-0 block h-11 w-full cursor-pointer accent-purple ${isOff ? 'opacity-50' : ''}`}
      />
    </div>
  );
}

/** A speaker with sound waves, or with a cross when nothing can be heard. */
function SpeakerIcon({ isSilent }: { isSilent: boolean }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round">
      <path d="M3 9h4l5-4v14l-5-4H3z" fill="currentColor" />
      {isSilent ? (
        <path d="M16 9l5 6m0-6l-5 6" strokeLinecap="round" />
      ) : (
        <path d="M16 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" strokeLinecap="round" />
      )}
    </svg>
  );
}
