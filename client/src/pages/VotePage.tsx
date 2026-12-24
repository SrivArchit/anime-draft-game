import type { RoomState, VoteState } from '@anime-draft/shared';
import { CharacterPicture } from '../components/CharacterPicture.tsx';
import { LeaveButton } from '../components/LeaveButton.tsx';
import { PageHeading } from '../components/PageHeading.tsx';
import { PlayerStatus } from '../components/PlayerStatus.tsx';
import { Problem } from '../components/Problem.tsx';
import { useAction } from '../components/useAction.ts';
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
  const nameOf = (id: string) => (id === myId ? 'you' : (state.players.find(({ playerId }) => playerId === id)?.username ?? ''));
  // The tab's own vote. room_state never says it.
  const myVote = choices?.vote ?? null;
  const waitingFor = state.players.filter(
    ({ playerId, status, connection }) => status === 'active' && connection === 'connected' && !vote.votedIds.includes(playerId),
  );

  return (
    <div className="absolute inset-x-0 top-0 grid min-h-svh grid-cols-[minmax(0,1fr)] grid-rows-[minmax(12px,1fr)_auto_auto] content-start gap-y-2 p-3 pt-0 tablet:grid-rows-[minmax(28px,1fr)_auto_auto] tablet:gap-y-4 tablet:p-6 tablet:pt-0 desktop:min-h-[max(100svh,600px)] desktop:grid-rows-[auto_auto_minmax(0,1fr)] desktop:gap-y-4 desktop:px-10 desktop:pt-[26px] desktop:pb-[22px]">
      <div
        className={`punched row-start-2 px-4 pt-7 pb-3 tablet:px-8 tablet:pt-10 tablet:pb-5 desktop:row-start-1 desktop:w-[clamp(560px,47vw,760px)] ${isEnding ? 'bg-crimson' : 'bg-card'}`}
      >
        <PageHeading className="m-0 text-[26px] leading-[1.1] text-balance tablet:text-[36px] desktop:text-[44px]">Who do you think won?</PageHeading>
        <p className="mt-1.5 leading-snug">
          {myVote === null ? 'Vote for the team you think scored highest. The scores come next.' : `Your vote: ${myVote === myId ? 'your own team' : `${nameOf(myVote)}’s team`}. You can change it until the time is up.`}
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
            <LeaveButton label="Leave" />
          </div>
        </div>
      </div>
      <section aria-labelledby="teams" className="row-start-3 desktop:row-start-2">
        <h2 id="teams" className="sr-only">
          Every team
        </h2>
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
                onVote={() => void run(() => castVote(player.playerId))}
              />
            </li>
          ))}
        </ul>
        <div className="mt-2 font-bold text-highlight empty:hidden">
          <Problem text={problem} />
        </div>
      </section>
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
  onVote: () => void;
};

/** One team: a button that votes for it, or only its picks for a player who forfeited. */
function Team({ state, player, myId, hasVoted, isMyVote, isDisabled, kanjiOf, onVote }: TeamProps) {
  const { playerId, username, status, connection } = player;
  const isMe = playerId === myId;
  const canWin = status === 'active';
  const picksId = `picks-${playerId}`;
  const isHere = canWin && connection === 'connected';

  const content = (
    <>
      <span className="mb-1 flex items-baseline justify-between gap-x-3 leading-tight tablet:mb-1.5">
        <span className="min-w-0 truncate text-[15px] font-bold tablet:text-[17px]">
          {username}
          {isMe && <span className="font-normal"> (you)</span>}
        </span>
        <span className="shrink-0 text-[13px] tablet:text-[14px]">
          {isMyVote && <span className="mr-2 font-bold">Your vote</span>}
          {hasVoted && (
            <span className={isMyVote ? '' : 'text-highlight'}>
              <span aria-hidden>✓ </span>Voted
            </span>
          )}
          {!hasVoted && isHere && <span className={isMyVote ? '' : 'text-text-2'}>Not voted yet</span>}
        </span>
      </span>
      {!isHere && !hasVoted && (
        <span className="mb-1 block text-[13px] text-text-2 [&>p]:inline">
          <PlayerStatus player={player} />
        </span>
      )}
      <Picks state={state} player={player} picksId={picksId} kanjiOf={kanjiOf} />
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

/** A small face for each attribute, in the configured order. Forfeited teams fade, but stay readable. */
function Picks({ state, player, picksId, kanjiOf }: { state: RoomState; player: Player; picksId: string; kanjiOf: (key: string) => string }) {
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
      <span aria-hidden className={`grid auto-cols-[minmax(0,1fr)] grid-flow-col gap-[3px] desktop:gap-1 ${player.status === 'forfeited' ? 'opacity-50' : ''}`}>
        {state.attributes.map(({ key, name }) => {
          const pick = picks.find(({ attributeKey }) => attributeKey === key);
          return (
            <span
              key={key}
              title={describe(name, key)}
              className={`relative block h-[clamp(26px,5.4svh,40px)] border-b-[3px] bg-bg-2 tablet:h-[clamp(38px,6.4svh,56px)] desktop:h-[clamp(48px,10svh,96px)] ${pick ? 'border-purple' : 'border-mute'}`}
            >
              {pick ? (
                <CharacterPicture character={pick.character} shape="face" />
              ) : (
                <span className="grid size-full place-items-center font-display text-[13px] leading-none text-line desktop:text-[17px]">{kanjiOf(key)}</span>
              )}
            </span>
          );
        })}
      </span>
    </>
  );
}

/** Who the vote still waits for. Someone who left or dropped doesn't hold it up. */
function describeWaiting(waitingFor: Player[], myId: string): string {
  if (waitingFor.length === 0) return 'Everyone here has voted.';
  const names = waitingFor.map(({ playerId, username }) => (playerId === myId ? 'you' : username));
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  return `Waiting for ${list}.`;
}
