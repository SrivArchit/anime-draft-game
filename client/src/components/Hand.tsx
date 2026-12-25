import type { RoomState } from '@anime-draft/shared';
import { useLayoutEffect, useRef, type CSSProperties, type RefObject } from 'react';
import { useRoom } from '../room/useRoom.ts';
import { landingMark } from './Flight.tsx';
import { PlayerStatus } from './PlayerStatus.tsx';
import { Problem } from './Problem.tsx';
import { FilledSlot, Kanji, kanjiSlotName, kanjiSlotText, slot, slotName, SlotPicture, slotText } from './Slot.tsx';
import { buildKey, namesOf, picksOfBuild, playersOf, teamOf } from './teams.ts';
import { useAction } from './useAction.ts';

type HandProps = {
  state: RoomState;
  turn: NonNullable<RoomState['turn']>;
  myId: string;
  kanjiOf: (key: string) => string;
  /** Takes the focus when the buttons go away with the turn. */
  nextFocus: RefObject<HTMLElement | null>;
};

/**
 * Your own build along the bottom: one slot for each attribute. On your turn, the open ones
 * are buttons. In a Team duel it is your team's build, and each card says who placed it.
 */
export function Hand({ state, turn, myId, kanjiOf, nextFocus }: HandProps) {
  const { isConnected, pick } = useRoom();
  const { problem, run } = useAction();
  const section = useRef<HTMLElement>(null);
  const isMyTurn = turn.playerId === myId;
  const myTeam = teamOf(state, myId);
  const picks = picksOfBuild(state, myId);
  const placerOf = (playerId: string) =>
    myTeam === null ? undefined : playerId === myId ? 'You' : state.players.find((player) => player.playerId === playerId)?.username;
  const landing = buildKey(state, myId);
  const title = isMyTurn ? 'Pick one attribute' : myTeam === null ? 'Your build' : 'Your team’s build';

  // A keyboard user whose button went away would start again at the top of the page.
  useLayoutEffect(() => {
    const buttons = section.current;
    return () => {
      if (buttons?.contains(document.activeElement)) nextFocus.current?.focus();
    };
  }, [nextFocus]);

  const count = state.attributes.length;
  const columns: CSSProperties & Record<'--all' | '--half', number> = { '--all': count, '--half': Math.ceil(count / 2) };

  return (
    <section ref={section} aria-label={title} className="relative flex h-full flex-col">
      <h2 className="sr-only">{title}</h2>
      {myTeam !== null && <TeamLabel state={state} myId={myId} />}
      {/* In a narrow window the slots take two rows. */}
      <ul
        style={columns}
        className="grid min-h-0 flex-1 auto-rows-[minmax(0,1fr)] grid-cols-[repeat(var(--half),minmax(0,1fr))] gap-1.5 tablet:gap-2.5 short:grid-cols-[repeat(var(--all),minmax(0,1fr))] short:gap-1 desktop:grid-cols-[repeat(var(--all),minmax(0,1fr))] desktop:gap-3"
      >
        {state.attributes.map(({ key, name, description }) => {
          const taken = picks.find(({ attributeKey }) => attributeKey === key);
          const isOpen = isMyTurn && turn.availableAttributes.includes(key);
          return (
            <li key={key} data-landing={landingMark(landing, key)} className="[container-type:size]">
              {taken && <FilledSlot name={name} pick={taken} className="border-line" placer={placerOf(taken.playerId)} />}
              {!taken && isOpen && (
                // These stay active at 0 seconds, because the server still accepts a pick for a moment.
                <button
                  type="button"
                  data-own-sound // it plays "pick" when the server takes it, not a click
                  aria-label={name}
                  aria-describedby={`about-${key}`}
                  disabled={!isConnected}
                  onClick={() => void run(() => pick(turn.turnId, key))}
                  className={`${slot} group relative m-0 size-full cursor-pointer rounded-none border-purple bg-card text-text transition-transform duration-150 disabled:cursor-not-allowed enabled:hover:-translate-y-2 enabled:focus-visible:-translate-y-2 enabled:active:-translate-y-2 motion-reduce:transition-none desktop:enabled:hover:-translate-y-[18px] desktop:enabled:focus-visible:-translate-y-[18px]`}
                >
                  <Kanji text={kanjiOf(key)} className="text-highlight" />
                  <span className={`${slotName} ${kanjiSlotName}`}>{name}</span>
                  <span id={`about-${key}`} className={`${slotText} ${kanjiSlotText} text-text-2 max-tablet:hidden short:hidden`}>
                    {description}
                  </span>
                  {/* Lies on top while the slot is aimed at. It shows what the slot would become. */}
                  <span
                    aria-hidden
                    className={`${slot} absolute -inset-[1.5px] border-highlight bg-highlight text-bg opacity-0 transition-opacity duration-150 group-enabled:group-hover:opacity-100 group-enabled:group-focus-visible:opacity-100 group-enabled:group-active:opacity-100 motion-reduce:transition-none`}
                  >
                    <SlotPicture character={turn.character} />
                    <span className={slotName}>{name}</span>
                    <span className={slotText}>Take this</span>
                  </span>
                </button>
              )}
              {!taken && !isOpen && (
                <div className={`${slot} relative size-full border-mute bg-bg-2`}>
                  <Kanji text={kanjiOf(key)} className="text-line" />
                  <p className={`${slotName} ${kanjiSlotName}`}>{name}</p>
                  <p className={`${slotText} ${kanjiSlotText} text-text-2 max-tablet:hidden short:hidden`}>{description}</p>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      <div className="absolute right-0 bottom-full z-10 mb-3 bg-bg px-3 py-1 font-bold text-highlight empty:hidden">
        <Problem text={problem} />
      </div>
    </section>
  );
}

/** "Your team · Archit & Rin" over a Team duel's slots, with your teammate's connection when they are away. */
function TeamLabel({ state, myId }: { state: RoomState; myId: string }) {
  const team = teamOf(state, myId);
  if (team === null) return null;
  const players = playersOf(state, team);
  const away = players.filter(({ playerId, status, connection }) => playerId !== myId && (status !== 'active' || connection !== 'connected'));
  return (
    <div className="mb-1 flex min-w-0 items-baseline gap-x-3 text-[14px] leading-tight short:mb-0.5 short:text-[13px] desktop:mb-1.5">
      <p className="min-w-0 truncate font-bold">
        Your team <span className="font-medium text-text-2">· {namesOf(players)}</span>
      </p>
      {away.map((player) => (
        <div key={player.playerId} className="flex shrink-0 gap-1 text-[13px] text-text-2">
          <span>{player.username}:</span>
          <PlayerStatus player={player} />
        </div>
      ))}
    </div>
  );
}
