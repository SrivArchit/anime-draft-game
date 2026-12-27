import type { RoomState } from '@anime-draft/shared';
import { useLayoutEffect, useRef, type CSSProperties, type RefObject } from 'react';
import { useRoom, type ActionResult } from '../room/useRoom.ts';
import type { Character } from './CharacterCard.tsx';
import { landingMark } from './Flight.tsx';
import { PlayerStatus } from './PlayerStatus.tsx';
import { Problem } from './Problem.tsx';
import { FilledSlot, Kanji, kanjiSlotName, kanjiSlotText, slot, slotName, SlotPicture, slotText } from './Slot.tsx';
import { buildKey, namesOf, picksOfBuild, playersOf, teamOf } from './teams.ts';
import { useAction } from './useAction.ts';

type HandProps = {
  state: RoomState;
  /** Null while everyone looks at a Mega draft's cards. */
  turn: RoomState['turn'];
  myId: string;
  /**
   * What a free slot takes on your turn: the card this turn dealt, or in a Mega draft on a
   * laptop the open card you chose. Null: the slots only show the build.
   */
  card: Character | null;
  kanjiOf: (key: string) => string;
  /** Takes the focus when the buttons go away with the turn. */
  nextFocus: RefObject<HTMLElement | null>;
  /** A Bid war sends its own requests for a slot. Without these it is a turn's pick or suggestion. */
  onTake?: (attributeKey: string) => Promise<ActionResult>;
  onSuggest?: (attributeKey: string | null) => Promise<ActionResult>;
};

/**
 * Your own build along the bottom: one slot for each attribute. On your turn, the open ones
 * are buttons. In a Team duel it is your team's build, and each card says who placed it.
 * While your teammate picks, the open ones are buttons to suggest one to them.
 * In a Mega draft they are buttons only once you have chosen one of the open cards.
 */
export function Hand({ state, turn, myId, card, kanjiOf, nextFocus, onTake, onSuggest }: HandProps) {
  const { isConnected, pick, takeCard, suggest } = useRoom();
  const { problem, run } = useAction();
  const section = useRef<HTMLElement>(null);
  const isMyTurn = turn !== null && turn.playerId === myId;
  // A button only sends this while its turn is on the page.
  const turnId = turn?.turnId ?? 0;
  const myTeam = teamOf(state, myId);
  const picks = picksOfBuild(state, myId);
  const placerOf = (playerId: string) =>
    myTeam === null ? undefined : playerId === myId ? 'You' : state.players.find((player) => player.playerId === playerId)?.username;
  const landing = buildKey(state, myId);
  const title = isMyTurn && card ? 'Pick one attribute' : myTeam === null ? 'Your build' : 'Your team’s build';
  // The server says who may suggest. The suggestion is on this build only if its player is in your team.
  // In a Mega draft a teammate suggests one of the open cards instead, and the cards show it.
  const canSuggest = turn !== null && turn.suggesterIds.includes(myId) && state.openCards === null;
  const suggestion = turn?.suggestion ?? null;
  const isOnMyBuild = turn !== null && myTeam !== null && teamOf(state, turn.playerId) === myTeam;
  const suggester = suggestion && isOnMyBuild ? (suggestion.playerId === myId ? 'You' : (state.players.find(({ playerId }) => playerId === suggestion.playerId)?.username ?? '')) : null;

  // A keyboard user whose button went away would start again at the top of the page.
  useLayoutEffect(() => {
    const buttons = section.current;
    return () => {
      if (buttons?.contains(document.activeElement)) nextFocus.current?.focus();
    };
  }, [nextFocus]);

  const count = state.attributes.length;
  const columns: CSSProperties & Record<'--all' | '--half', number> = { '--all': count, '--half': Math.ceil(count / 2) };
  // A Mega draft's open card goes in the same request as its attribute.
  const take = (character: Character, key: string) => (onTake ? onTake(key) : state.openCards ? takeCard(turnId, character.characterId, key) : pick(turnId, key));
  const suggestSlot = onSuggest ?? ((key: string | null) => suggest(turnId, key));
  const available = turn?.availableAttributes ?? [];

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
          const isFree = isMyTurn && available.includes(key);
          const isOpen = isFree && card !== null;
          const isSuggestable = canSuggest && available.includes(key);
          const isSuggested = suggester !== null && suggestion?.attributeKey === key;
          return (
            <li key={key} data-landing={landingMark(landing, key)} className="[container-type:size]">
              {taken && <FilledSlot name={name} pick={taken} className="border-line" placer={placerOf(taken.playerId)} />}
              {!taken && isOpen && card && (
                // These stay active at 0 seconds, because the server still accepts a pick for a moment.
                <button
                  type="button"
                  data-own-sound // it plays "pick" when the server takes it, not a click
                  aria-label={name}
                  aria-describedby={isSuggested ? `about-${key} tip-${key}` : `about-${key}`}
                  disabled={!isConnected}
                  onClick={() => void run(() => take(card, key))}
                  className={`${slot} group relative m-0 size-full cursor-pointer rounded-none ${isSuggested ? 'border-highlight' : 'border-purple'} bg-card text-text transition-transform duration-150 disabled:cursor-not-allowed enabled:hover:-translate-y-2 enabled:focus-visible:-translate-y-2 enabled:active:-translate-y-2 motion-reduce:transition-none desktop:enabled:hover:-translate-y-[18px] desktop:enabled:focus-visible:-translate-y-[18px]`}
                >
                  {isSuggested && <Tip id={`tip-${key}`} suggester={suggester} />}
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
                    <SlotPicture character={card} />
                    <span className={slotName}>{name}</span>
                    <span className={slotText}>Take this</span>
                  </span>
                </button>
              )}
              {!taken && !isOpen && isSuggestable && (
                // Pressed: this is your suggestion, and pressing it again takes it back.
                <button
                  type="button"
                  aria-label={`Suggest ${name}`}
                  aria-pressed={isSuggested}
                  aria-describedby={`about-${key}`}
                  disabled={!isConnected}
                  onClick={() => void run(() => suggestSlot(isSuggested ? null : key))}
                  className={`${slot} relative m-0 size-full cursor-pointer rounded-none ${isSuggested ? 'border-highlight bg-card' : 'border-dashed border-purple bg-bg-2'} text-text disabled:cursor-not-allowed enabled:hover:border-solid enabled:hover:border-highlight enabled:focus-visible:border-solid enabled:focus-visible:border-highlight`}
                >
                  {isSuggested && <Tip suggester={suggester} isHidden />}
                  <Kanji text={kanjiOf(key)} className={isSuggested ? 'text-highlight' : 'text-line'} />
                  <span className={`${slotName} ${kanjiSlotName}`}>{name}</span>
                  <span id={`about-${key}`} className={`${slotText} ${kanjiSlotText} text-text-2 max-tablet:hidden short:hidden`}>
                    {description}
                  </span>
                </button>
              )}
              {!taken && !isOpen && !isSuggestable && (
                // Free on your turn, but you haven't chosen an open card yet.
                <div className={`${slot} relative size-full ${isSuggested ? 'border-highlight bg-bg-2' : isFree ? 'border-purple bg-card' : 'border-mute bg-bg-2'}`}>
                  {isSuggested && <Tip suggester={suggester} />}
                  <Kanji text={kanjiOf(key)} className={isFree ? 'text-highlight' : 'text-line'} />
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

/**
 * "Tip" on the slot that a teammate suggested, in the top corner. Screen readers hear who
 * suggested it, except on your own suggestion's button, which says so by being pressed.
 */
function Tip({ id, suggester, isHidden = false }: { id?: string; suggester: string | null; isHidden?: boolean }) {
  return (
    <span aria-hidden={isHidden || undefined} className="absolute top-0 left-0 z-10 bg-highlight px-1 text-[13px] leading-tight font-bold text-bg">
      <span aria-hidden>Tip</span>
      <span id={id} className="sr-only">
        {suggester === 'You' ? 'You suggest this.' : `${suggester} suggests this.`}
      </span>
    </span>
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
