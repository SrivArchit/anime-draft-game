import type { ClashState, RoomState } from '@anime-draft/shared';
import { useLayoutEffect, useRef, type RefObject } from 'react';
import { ActionButton } from '../components/ActionButton.tsx';
import type { Character } from '../components/CharacterCard.tsx';
import { CharacterPicture } from '../components/CharacterPicture.tsx';
import { LeaveButton } from '../components/LeaveButton.tsx';
import { PageHeading } from '../components/PageHeading.tsx';
import { Problem } from '../components/Problem.tsx';
import { ReactionBubbles } from '../components/Reactions.tsx';
import { useAction } from '../components/useAction.ts';
import { useRoom } from '../room/useRoom.ts';
import { useIsStill } from '../scene/useMedia.ts';

type ClashPageProps = { state: RoomState; clash: ClashState; myId: string };

/** One side of the Clash: a player, or a team, with their character for this round. */
type Side = {
  key: string;
  playerIds: string[];
  points: number;
  /** "You", "Kabir", "Your team" or "Team 2". */
  name: string;
  /** A team's players, "Archit & Rin". Null without teams. */
  members: string | null;
  isMine: boolean;
  pick: RoomState['selections'][number] | undefined;
  /** Null while everyone looks at the characters. */
  outcome: 'won' | 'lost' | 'even' | null;
};

/**
 * After the last pick, the attributes fight one by one. Each round first shows every side's
 * character for that attribute, then who got the point and how close it was. The server sends
 * one round at a time, never a later one, and the scores only once it is over.
 */
export function ClashPage({ state, clash, myId }: ClashPageProps) {
  const { config, skipClash, isConnected } = useRoom();
  const { problem, run } = useAction();
  const attribute = state.attributes.find(({ key }) => key === clash.attributeKey);
  const configured = config?.attributes.find(({ key }) => key === clash.attributeKey);
  const label = config?.clashLabels.find(({ key }) => key === clash.label) ?? null;
  const sides = findSides(state, clash, myId);
  const winner = sides.find(({ outcome }) => outcome === 'won');
  const fight = useRef<HTMLDivElement>(null);
  useRoundMotion(fight, clash);

  const me = state.players.find(({ playerId }) => playerId === myId);
  const canSkip = me?.status === 'active';
  const hasSkipped = clash.skippedIds.includes(myId);
  // Only those still here hold the results up: someone away doesn't.
  const here = state.players.filter(({ status, connection }) => status === 'active' && connection === 'connected');
  const skipping = here.filter(({ playerId }) => clash.skippedIds.includes(playerId)).length;
  const point = clash.wonBy === null ? '' : !winner ? 'Nobody gets the point.' : `${winner.name} ${winner.name === 'You' ? 'get' : 'gets'} the point.`;
  const isNeg = clash.label === 'neg';

  return (
    <div className="absolute inset-x-0 top-0 grid h-svh min-h-[320px] grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)_auto] gap-y-2 p-3 tablet:gap-y-3 tablet:p-6 short:gap-y-1.5 short:p-2 desktop:min-h-[600px] desktop:gap-y-4 desktop:px-10 desktop:pt-[26px] desktop:pb-[22px]">
      <div className="punched bg-card px-4 pt-6 pb-3 tablet:px-6 tablet:pt-8 tablet:pb-4 short:flex short:items-center short:gap-x-4 short:pt-5 short:pb-2 desktop:w-[clamp(560px,47vw,760px)] desktop:px-8 desktop:pt-10 desktop:pb-5">
        <div className="min-w-0 short:flex-1">
          <p className="m-0 text-[13px] leading-tight text-text-2 tablet:text-[15px]">
            Clash · Round {clash.round} of {clash.roundCount}
          </p>
          <PageHeading className="m-0 mt-1 text-[26px] leading-[1.1] tablet:text-[34px] short:text-[22px] desktop:text-[44px]">
            <span className="sr-only">Clash round {clash.round}: </span>
            {configured && (
              <span aria-hidden className="mr-2 text-highlight">
                {configured.kanji}
              </span>
            )}
            {attribute?.name ?? ''}
          </PageHeading>
          {/* Trash Bin says that the more useless character wins, so nobody thinks it's a bug. */}
          <p className="m-0 mt-1 line-clamp-2 text-[14px] leading-snug tablet:text-[16px] short:line-clamp-1">
            {configured?.clashNote ? <strong className="font-bold text-highlight">{configured.clashNote}</strong> : <span className="text-text-2">{attribute?.description}</span>}
          </p>
        </div>
        <Dots clash={clash} />
      </div>

      <section ref={fight} aria-labelledby="sides" className="relative min-h-0">
        <h2 id="sides" className="sr-only">
          Every side’s character for {attribute?.name ?? ''}
        </h2>
        <ul className={`m-0 grid h-full list-none gap-x-3 gap-y-2 p-0 tablet:gap-x-6 desktop:gap-x-10 ${columnsFor(sides.length)}`}>
          {sides.map((side, index) => (
            <li key={side.key} className="flex min-h-0 min-w-0 flex-col">
              <SideName side={side} />
              <FightCard side={side} tilt={tiltOf(index, sides.length)} kanji={configured?.kanji ?? ''} />
            </li>
          ))}
        </ul>
        {/* The label stands across the middle, over the gap between the cards. */}
        <div aria-hidden className="pointer-events-none absolute inset-0 grid place-items-center">
          {clash.phase === 'look' ? (
            <span data-vs className="font-display text-[28px] leading-none text-text-2 tablet:text-[40px]">
              vs
            </span>
          ) : (
            <div
              data-label={clash.label}
              className={`max-w-[min(92%,420px)] border px-4 py-2 text-center shadow-[0_8px_32px_var(--bg)] tablet:px-6 tablet:py-3 ${isNeg ? 'border-crimson bg-crimson' : clash.label === 'even' ? 'border-line bg-card' : 'border-highlight bg-card'}`}
            >
              <span className={`block font-display leading-none ${isNeg ? 'text-[34px] tablet:text-[52px]' : 'text-[26px] tablet:text-[40px]'} ${clash.label === 'even' ? 'text-text-2' : ''}`}>
                {label?.name ?? ''}
              </span>
              <span className="mt-1 block text-[14px] leading-tight font-bold tablet:text-[16px]">
                {label?.phrase ?? ''}. {point}
              </span>
            </div>
          )}
        </div>
        {/* Screen readers hear each result once. */}
        <p role="status" className="sr-only">
          {clash.phase === 'result' && `${attribute?.name ?? ''}: ${point} ${label?.name ?? ''}, ${label?.phrase ?? ''}.`}
        </p>
      </section>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 tablet:gap-x-6">
        {canSkip && (
          <ActionButton type="button" outlined disabled={!isConnected || hasSkipped} onClick={() => void run(skipClash)}>
            {hasSkipped ? 'Skipped' : 'Skip to the results'}
          </ActionButton>
        )}
        <p className="m-0 min-w-0 flex-1 text-[13px] leading-snug text-text-2 tablet:text-[15px]">
          {skipping > 0 && skipping < here.length ? `${skipping} of ${here.length} want to skip.` : 'The results come after the last round.'}
        </p>
        <LeaveButton label={<span className="block text-right">Leave</span>} />
        <div className="w-full font-bold text-highlight empty:hidden">
          <Problem text={problem} />
        </div>
      </div>
    </div>
  );
}

/** One dot per round. Fought rounds are filled, and the rest are empty and unnamed, so they give nothing away. */
function Dots({ clash }: { clash: ClashState }) {
  const shown = clash.phase === 'result' ? [...clash.past, { wonBy: clash.wonBy ?? [] }] : clash.past;
  return (
    <ol aria-label={`Round ${clash.round} of ${clash.roundCount}`} className="m-0 mt-3 flex list-none flex-wrap gap-1.5 p-0 short:mt-0 short:max-w-[40%] desktop:mt-4">
      {Array.from({ length: clash.roundCount }, (_, index) => {
        const round = shown[index];
        const isNow = index === clash.round - 1;
        const look = round ? (round.wonBy.length > 0 ? 'border-purple bg-purple' : 'border-line bg-line') : 'border-mute bg-transparent';
        return <li key={index} aria-hidden className={`size-3 rounded-full border-2 ${look} ${isNow ? 'outline-2 outline-offset-2 outline-highlight' : ''}`} />;
      })}
    </ol>
  );
}

function SideName({ side }: { side: Side }) {
  return (
    <p className="m-0 mb-1 flex min-w-0 items-baseline justify-between gap-x-2 leading-tight">
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="min-w-0 truncate text-[14px] font-bold tablet:text-[17px]" title={side.members ?? side.name}>
          {side.name}
          {side.members && <span className="font-normal text-text-2 max-tablet:hidden"> · {side.members}</span>}
        </span>
        <ReactionBubbles playerIds={side.playerIds} withNames={side.playerIds.length > 1} />
      </span>
      <span className="shrink-0 font-display text-[18px] leading-none tablet:text-[24px]">
        {side.points}
        <span className="sr-only"> {side.points === 1 ? 'point' : 'points'}</span>
      </span>
    </p>
  );
}

const fightCard = 'punched flex aspect-[3/5] h-[min(100cqh,calc(100cqw*5/3))] flex-col border bg-card px-1.5 pt-5 pb-1.5 tablet:px-2 tablet:pt-6 tablet:pb-2';

/** The side's character for this round, as large as its box allows. After the look, the winner stands out and the others dim. */
function FightCard({ side, tilt, kanji }: { side: Side; tilt: number; kanji: string }) {
  const { pick, outcome } = side;
  const character: Character | undefined = pick?.character;
  const look = outcome === 'won' ? 'border-highlight' : 'border-line-2';
  return (
    <div className="grid min-h-0 flex-1 place-items-center [container-type:size]">
      <article
        data-fight-card={outcome ?? 'look'}
        aria-label={character ? `${side.name}: ${character.name}, ${character.anime}` : `${side.name}: not taken`}
        style={{ rotate: `${tilt}deg` }}
        className={`${fightCard} ${look} transition-opacity duration-200 ${outcome === 'lost' ? 'opacity-55' : ''}`}
      >
        <div className={`min-h-0 flex-1 border-[1.5px] ${outcome === 'won' ? 'border-highlight' : 'border-line-2'}`}>
          {character ? (
            <CharacterPicture character={character} shape="card" />
          ) : (
            <span className="grid size-full place-items-center bg-bg-2 font-display text-[28px] text-line">{kanji}</span>
          )}
        </div>
        <h3 className="mt-1 line-clamp-2 text-[13px] leading-[1.1] [@container(height>=280px)]:text-[16px] [@container(height>=420px)]:text-[20px]">
          {character?.name ?? 'Not taken'}
        </h3>
        <p className="m-0 line-clamp-1 text-[13px] leading-tight text-text-2 [@container(height<200px)]:hidden">{character?.anime ?? ''}</p>
      </article>
    </div>
  );
}

/** 2 or 3 sides side by side. 4 in a row, or 2 by 2 on a phone. */
function columnsFor(count: number): string {
  if (count === 4) return 'grid-cols-2 grid-rows-2 tablet:grid-cols-4 tablet:grid-rows-1';
  return count === 3 ? 'grid-cols-3' : 'grid-cols-2';
}

/** The cards lean towards each other, like a hand of cards. */
const tiltOf = (index: number, count: number): number => (index - (count - 1) / 2) * 2.5;

function findSides(state: RoomState, clash: ClashState, myId: string): Side[] {
  const isTeams = state.players.some(({ team }) => team !== null);
  return clash.points.map(({ playerIds, points }) => {
    const isMine = playerIds.includes(myId);
    const players = state.players.filter(({ playerId }) => playerIds.includes(playerId));
    const team = players[0]?.team ?? null;
    const name = isTeams ? (isMine ? 'Your team' : `Team ${team ?? ''}`) : isMine ? 'You' : (players[0]?.username ?? '');
    const isWinner = clash.wonBy !== null && clash.wonBy.length > 0 && playerIds.every((playerId) => clash.wonBy?.includes(playerId));
    const outcome = clash.wonBy === null ? null : clash.wonBy.length === 0 ? 'even' : isWinner ? 'won' : 'lost';
    return {
      key: playerIds.join(' '),
      playerIds,
      points,
      name,
      members: isTeams ? players.map(({ playerId, username }) => (playerId === myId ? 'you' : username)).join(' & ') : null,
      isMine,
      pick: state.selections.find(({ playerId, attributeKey }) => playerIds.includes(playerId) && attributeKey === clash.attributeKey),
      outcome,
    };
  });
}

/**
 * Each round's cards come in, and its result lands. Neg diff slams in and the losing card shakes
 * once. Extreme diff: the cards pulse twice before the label shows. Only transform and opacity,
 * and nothing with reduced motion: the label just appears.
 */
function useRoundMotion(fight: RefObject<HTMLDivElement | null>, clash: ClashState) {
  const isStill = useIsStill();
  useLayoutEffect(() => {
    const section = fight.current;
    if (isStill || !section) return;
    const cards = [...section.querySelectorAll<HTMLElement>('[data-fight-card]')];
    const badge = section.querySelector<HTMLElement>('[data-label]');
    const animations: Animation[] = [];
    if (clash.phase === 'look') {
      cards.forEach((card, index) =>
        animations.push(card.animate([{ opacity: 0, transform: 'translateY(-14px)' }, { opacity: 1, transform: 'none' }], { duration: 260, delay: index * 40, easing: 'ease-out', fill: 'backwards' })),
      );
    } else if (badge) {
      const isExtreme = clash.label === 'extreme';
      if (isExtreme) {
        for (const card of cards) {
          animations.push(card.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.04)' }, { transform: 'scale(1)' }], { duration: 250, iterations: 2, easing: 'ease-in-out' }));
        }
      }
      const isNeg = clash.label === 'neg';
      const from = isNeg ? 'scale(1.6)' : 'scale(0.9)';
      animations.push(badge.animate([{ opacity: 0, transform: from }, { opacity: 1, transform: 'scale(1)' }], { duration: isNeg ? 220 : 200, delay: isExtreme ? 500 : 0, easing: 'ease-out', fill: 'backwards' }));
      if (isNeg) {
        for (const card of cards.filter(({ dataset }) => dataset.fightCard === 'lost')) {
          const shake = [0, -7, 7, -4, 0].map((x) => ({ transform: `translateX(${x}px)` }));
          animations.push(card.animate(shake, { duration: 280, delay: 120, easing: 'ease-in-out' }));
        }
      }
    }
    return () => animations.forEach((animation) => animation.cancel());
  }, [fight, clash.round, clash.phase, clash.label, isStill]);
}
