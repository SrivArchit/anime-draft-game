import { useId, useRef, type ToggleEvent } from 'react';
import { changeSoundSettings, playButtonSound, useSoundSettings } from '../sound/useSounds.ts';

type SoundButtonProps = {
  /** Over the page, at its top right. Every page but the draft, which has it in its status panel. */
  isFloating?: boolean;
};

/**
 * A speaker that opens the sound settings: Music volume, Effects volume and Mute. The
 * browser remembers them. The settings are a popover, so Escape, a click outside and
 * Tab all work the way they do everywhere.
 */
export function SoundButton({ isFloating = false }: SoundButtonProps) {
  const id = useId();
  const { music, effects, muted } = useSoundSettings();
  const button = useRef<HTMLButtonElement>(null);
  const isSilent = muted || (music === 0 && effects === 0);

  // A popover stands above everything, so it is placed beside its button as it opens.
  // Below the button, or above it in the lower half of the window.
  function place(event: ToggleEvent<HTMLDivElement>) {
    const from = button.current?.getBoundingClientRect();
    if (event.newState !== 'open' || !from) return;
    const { style } = event.currentTarget;
    const height = document.documentElement.clientHeight;
    style.right = `${Math.max(8, document.documentElement.clientWidth - from.right)}px`;
    style.top = from.bottom < height / 2 ? `${from.bottom + 8}px` : 'auto';
    style.bottom = from.bottom < height / 2 ? 'auto' : `${height - from.top + 8}px`;
  }

  return (
    <>
      <button
        ref={button}
        type="button"
        popoverTarget={id}
        aria-label={isSilent ? 'Sound, off' : 'Sound'}
        className={`m-0 grid size-11 shrink-0 cursor-pointer place-items-center rounded-[3px] border border-line bg-card p-0 text-text hover:border-line-2 ${isFloating ? 'absolute top-3 right-3 z-10' : ''}`}
      >
        <SpeakerIcon isSilent={isSilent} />
      </button>
      <div
        id={id}
        popover="auto"
        aria-label="Sound"
        onBeforeToggle={place}
        className="punched fixed inset-auto m-0 w-[min(280px,100vw-16px)] rounded-[3px] border border-line-2 bg-card px-5 pt-7 pb-4 text-text"
      >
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
