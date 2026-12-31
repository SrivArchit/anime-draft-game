import type { RoomState, VoteState } from '@anime-draft/shared';
import { useLayoutEffect, useRef, type CSSProperties, type RefObject } from 'react';
import { CharacterPicture } from '../components/CharacterPicture.tsx';
import { LeaveButton } from '../components/LeaveButton.tsx';
import { PageHeading } from '../components/PageHeading.tsx';
import { PlayerStatus } from '../components/PlayerStatus.tsx';
import { Problem } from '../components/Problem.tsx';
import { ReactionBubbles } from '../components/Reactions.tsx';
import { useAction } from '../components/useAction.ts';
import { WinNotice } from '../components/WinNotice.tsx';
import { useRoom, useSecondsLeft } from '../room/useRoom.ts';
import { lastSeconds } from '../scene/moon.ts';

type OpenVote = Extract<VoteState, { isOpen: true }>;
type Player = RoomState['players'][number];
type VotePageProps = { state: RoomState; vote: OpenVote; myId: string };

/**
 * "Who do you think won?" between the last pick and the scores. Every team in seat order,
 * and one vote each, which can change until the time is up. Everyone sees who has voted,
 * never for whom. The moon is the timer, and the seconds are a number here too.
 */
export function VotePage({ state, vote, myId }: VotePageProps) {
  const { config, choices, castVote, isConnected } = useRoom();
  const { problem, run } = useAction();
  const seconds = useSecondsLeft(vote.remainingMs);
  const isEnding = isConnected && seconds <= lastSeconds;
  const kanjiOf = (key: string) => config?.attributes.find((attribute) => attribute.key === key)?.kanji ?? '';
  const shortOf = (key: string) => config?.attributes.find((attribute) => attribute.key === key)?.short ?? '';
  // How many pictures go in a row: all of them, or half where the names wouldn't fit under them.
  const columns = { '--all': state.attributes.length, '--half': Math.ceil(state.attributes.length / 2) } as CSSProperties;
  const nameOf = (id: string) => (id === myId ? 'you' : (state.players.find(({ playerId }) => playerId === id)?.username ?? ''));
  const page = useRef<HTMLDivElement>(null);
  const header = useRef<HTMLDivElement>(null);
  const teams = useRef<HTMLElement>(null);
  const room = useRef<HTMLDivElement>(null);
  useTallerPictures(page, header, teams, room);
  // The tab's own vote. room_state never says it.
  const myVote = choices?.vote ?? null;
  // A player who dropped may come back, so the vote waits for them too. One who left doesn't count.
  const waitingFor = state.players.filter(
    ({ playerId, status, connection }) => status === 'active' && connection !== 'offline' && !vote.votedIds.includes(playerId),
  );

  return (
    <div ref={page} className="absolute inset-x-0 top-0 grid min-h-svh grid-cols-[minmax(0,1fr)] grid-rows-[minmax(12px,1fr)_auto_auto] content-start gap-y-2 p-3 pt-0 tablet:grid-rows-[minmax(28px,1fr)_auto_auto] tablet:gap-y-4 tablet:p-6 tablet:pt-0 desktop:min-h-[max(100svh,600px)] desktop:grid-rows-[auto_auto_minmax(0,1fr)] desktop:gap-y-4 desktop:px-10 desktop:pt-[26px] desktop:pb-[22px]">
      <div
        ref={header}
        className={`punched row-start-2 px-4 pt-7 pb-3 tablet:px-8 tablet:pt-10 tablet:pb-5 desktop:row-start-1 desktop:w-[clamp(620px,52vw,760px)] ${isEnding ? 'bg-crimson' : 'bg-card'}`}
      >
        {/* One line on a laptop, so the teams keep their room. */}
        <PageHeading className="m-0 text-[26px] leading-[1.1] text-balance tablet:text-[36px] desktop:text-[40px]">Who do you think won?</PageHeading>
        <p className="mt-1.5 leading-snug">
          <WinNotice state={state} />
          {myVote === null ? `Vote for the team you think scored ${state.settings.howToWin === 'lowest-score' ? 'lowest' : 'highest'}. The scores come next.` : `Your vote: ${myVote === myId ? 'your own team' : `${nameOf(myVote)}’s team`}. You can change it until the time is up.`}
        </p>
        <div className="mt-3 flex items-end gap-x-3 tablet:gap-x-6">
          {/* Without a connection, the page can't know the time. */}
          {isConnected && (
            <p role="timer" className="shrink-0 text-[14px] leading-tight">
              <span className="block font-display text-[44px] leading-none tablet:text-[56px] desktop:text-[64px]">{seconds}</span> seconds left
            </p>
          )}
          <p role="status" className={`line-clamp-2 min-w-0 flex-1 text-[13px] leading-snug tablet:text-[16px] ${isEnding ? '' : 'text-text-2'}`}>
            {describeWaiting(waitingFor, myId)}
          </p>
          <div className={`shrink-0 ${isEnding ? '[&>button]:text-text' : ''}`}>
            <LeaveButton label={<span className="block text-right">Leave</span>} />
          </div>
        </div>
      </div>
      <section ref={teams} aria-labelledby="teams" className="row-start-3 desktop:row-start-2">
        <h2 id="teams" className="sr-only">
          Every team
        </h2>
        {/* A phone has no room for names under the pictures, so one row of short labels stands above them, in line. */}
        <div aria-hidden style={columns} className={`mb-1 border-l-4 border-transparent px-3 text-center text-[13px] leading-none font-bold tablet:hidden ${pictureGrid}`}>
          {state.attributes.map(({ key }) => (
            <span key={key}>{shortOf(key)}</span>
          ))}
        </div>
        {/* Two teams side by side on a desktop, so that the faces are about square. */}
        <ul className="grid gap-1.5 tablet:gap-2 desktop:grid-cols-2 desktop:gap-3">
          {state.players.map((player) => (
            <li key={player.playerId}>
              <Team
                state={state}
                player={player}
                myId={myId}
                hasVoted={vote.votedIds.includes(player.playerId)}
                isMyVote={myVote === player.playerId}
                isDisabled={!isConnected}
                kanjiOf={kanjiOf}
                columns={columns}
                onVote={() => void run(() => castVote(player.playerId))}
              />
            </li>
          ))}
        </ul>
        <div className="mt-2 font-bold text-highlight empty:hidden">
          <Problem text={problem} />
        </div>
      </section>
      {/* The room left at the bottom of a laptop's page. useTallerPictures gives it to the pictures. */}
      <div ref={room} aria-hidden data-room className="hidden desktop:row-start-3 desktop:block" />
    </div>
  );
}

type TeamProps = {
  state: RoomState;
  player: Player;
  myId: string;
  hasVoted: boolean;
  isMyVote: boolean;
  isDisabled: boolean;
  kanjiOf: (key: string) => string;
  columns: CSSProperties;
  onVote: () => void;
};

/** One team: a button that votes for it, or only its picks for a player who forfeited. */
function Team({ state, player, myId, hasVoted, isMyVote, isDisabled, kanjiOf, columns, onVote }: TeamProps) {
  const { playerId, username, status, connection } = player;
  const isMe = playerId === myId;
  const canWin = status === 'active';
  const picksId = `picks-${playerId}`;
  const isHere = canWin && connection === 'connected';

  const content = (
    <>
      <span className="mb-1 flex items-baseline justify-between gap-x-3 leading-tight tablet:mb-1.5">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="min-w-0 truncate text-[15px] font-bold tablet:text-[17px]">
            {username}
            {isMe && <span className="font-normal"> (you)</span>}
          </span>
          <ReactionBubbles playerIds={[playerId]} />
        </span>
        <span className="shrink-0 text-[13px] tablet:text-[14px]">
          {isMyVote && <span className="mr-2 font-bold">Your vote</span>}
          {hasVoted && (
            <span className={isMyVote ? '' : 'text-highlight'}>
              <span aria-hidden>✓ </span>Voted
            </span>
          )}
          {!hasVoted && isHere && <span className={isMyVote ? '' : 'text-text-2'}>Not voted yet</span>}
          {/* Someone away, or out, says so in the same place, so their row is no taller. */}
          {!hasVoted && !isHere && (
            <span className={`[&>p]:inline ${isMyVote ? '' : 'text-text-2'}`}>
              <PlayerStatus player={player} />
            </span>
          )}
        </span>
      </span>
      <Picks state={state} player={player} picksId={picksId} kanjiOf={kanjiOf} columns={columns} />
    </>
  );

  if (!canWin) return <div className="border-l-4 border-transparent bg-card px-3 py-2 tablet:px-4">{content}</div>;
  return (
    <button
      type="button"
      aria-pressed={isMyVote}
      aria-label={isMe ? 'Vote for your own team' : `Vote for ${username}’s team`}
      aria-describedby={picksId}
      disabled={isDisabled}
      onClick={onVote}
      className={`m-0 block w-full cursor-pointer rounded-none border-0 border-l-4 px-3 py-2 text-left tablet:px-4 disabled:cursor-not-allowed ${isMyVote ? 'border-highlight bg-purple text-bg' : 'border-transparent bg-card text-text enabled:hover:border-highlight enabled:focus-visible:border-highlight'}`}
    >
      {content}
    </button>
  );
}

type PicksProps = { state: RoomState; player: Player; picksId: string; kanjiOf: (key: string) => string; columns: CSSProperties };

/**
 * A small face for each attribute, in the configured order, with its name under it from
 * tablets up. Forfeited teams' faces fade, but their names stay readable.
 */
function Picks({ state, player, picksId, kanjiOf, columns }: PicksProps) {
  const picks = state.selections.filter(({ playerId }) => playerId === player.playerId);
  const describe = (name: string, key: string) => {
    const pick = picks.find(({ attributeKey }) => attributeKey === key);
    return `${name}: ${pick ? pick.character.name : 'empty'}${pick?.source === 'auto' ? ' (picked by the server)' : ''}`;
  };
  return (
    <>
      <span id={picksId} className="sr-only">
        {state.attributes.map(({ key, name }) => describe(name, key)).join('. ')}
      </span>
      <span aria-hidden style={columns} className={`${pictureGrid} ${twoRows}`}>
        {state.attributes.map(({ key, name }) => {
          const pick = picks.find(({ attributeKey }) => attributeKey === key);
          return (
            <span key={key} title={describe(name, key)} className="block min-w-0">
              <span data-face className={`relative block border-b-[3px] bg-bg-2 ${faceHeight} ${pick ? 'border-purple' : 'border-mute'} ${player.status === 'forfeited' ? 'opacity-50' : ''}`}>
                {pick ? (
                  <CharacterPicture character={pick.character} shape="face" />
                ) : (
                  <span className="grid size-full place-items-center font-display text-[13px] leading-none text-line desktop:text-[17px]">{kanjiOf(key)}</span>
                )}
              </span>
              <span data-name className="mt-0.5 hidden text-center text-[13px] leading-[1.15] tablet:block">
                {name}
              </span>
            </span>
          );
        })}
      </span>
    </>
  );
}

// The pictures of a team, and the phone's row of short labels above them, share one grid.
// --all and --half are the number of attributes and half of it, rounded up.
const pictureGrid = 'grid grid-cols-[repeat(var(--all),minmax(0,1fr))] gap-[3px] desktop:gap-1';
// "Durability", the longest word, needs about 57px at 13px. Where the pictures would be
// narrower, they go in two rows: on small tablets, and in the desktop's two columns of teams.
const twoRows =
  'tablet:max-[719px]:grid-cols-[repeat(var(--half),minmax(0,1fr))] tablet:max-[719px]:gap-y-1.5 desktop:max-[1499px]:grid-cols-[repeat(var(--half),minmax(0,1fr))] desktop:max-[1499px]:gap-y-2';
// Lower pictures where there are two rows, so the page still fits without scrolling. On a laptop,
// --fill adds the room left under the teams: see useTallerPictures.
const faceHeight =
  'h-[clamp(26px,5.4svh,40px)] tablet:max-[719px]:h-[clamp(28px,4svh,40px)] min-[720px]:max-desktop:h-[clamp(38px,6.4svh,56px)] desktop:max-[1499px]:h-[calc(clamp(40px,7svh,80px)_+_var(--fill,0px))] min-[1500px]:h-[calc(clamp(48px,10svh,96px)_+_var(--fill,0px))]';

/**
 * On a laptop, the pictures grow into the room left at the bottom of the page, so that wide, low
 * faces don't lose the tops of their heads. They stop at square, and never get lower than
 * faceHeight makes them. The room depends on how many teams there are and on how the names
 * wrap, so it is measured. The page grows taller with the pictures, so this is exact after one try.
 */
function useTallerPictures(
  page: RefObject<HTMLDivElement | null>,
  header: RefObject<HTMLDivElement | null>,
  teams: RefObject<HTMLElement | null>,
  room: RefObject<HTMLDivElement | null>,
) {
  useLayoutEffect(() => {
    let frame = 0;
    const fit = () => {
      const [outer, section, left] = [page.current, teams.current, room.current];
      const faces = [...(section?.querySelectorAll<HTMLElement>('[data-face]') ?? [])];
      if (!outer || !section || !left || !faces[0]) return;
      if (!matchMedia('(min-width: 1024px)').matches) {
        section.style.removeProperty('--fill');
        return;
      }
      const fill = parseFloat(section.style.getPropertyValue('--fill')) || 0;
      const { width, height } = faces[0].getBoundingClientRect();
      // Rows of pictures above each other, counting every team.
      const rows = new Set(faces.map((face) => Math.round(face.getBoundingClientRect().top))).size;
      // A page that is already too long has less than no room: it gives back what it is over by.
      const shortest = parseFloat(getComputedStyle(outer).minHeight) || document.documentElement.clientHeight;
      const spare = left.offsetHeight - (outer.offsetHeight - shortest);
      const next = Math.floor(Math.min(Math.max(0, fill + spare / rows), Math.max(0, width - (height - fill))));
      section.style.setProperty('--fill', `${next}px`);
    };
    // A change that the observer sees waits for the next frame: changing a size during its call is an error.
    const later = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    };
    fit();
    const sizes = new ResizeObserver(later);
    for (const element of [header.current, teams.current]) if (element) sizes.observe(element);
    addEventListener('resize', fit);
    void document.fonts.ready.then(later);
    return () => {
      cancelAnimationFrame(frame);
      sizes.disconnect();
      removeEventListener('resize', fit);
    };
  }, [page, header, teams, room]);
}

/** Who the vote still waits for: everyone who hasn't left. */
function describeWaiting(waitingFor: Player[], myId: string): string {
  if (waitingFor.length === 0) return 'Everyone here has voted.';
  const names = waitingFor.map(({ playerId, username }) => (playerId === myId ? 'you' : username));
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  return `Waiting for ${list}.`;
}
