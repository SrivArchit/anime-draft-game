import type { RoomState } from '@anime-draft/shared';
import { useRef, useState } from 'react';
import { FlagDialog } from '../components/FlagDialog.tsx';
import { PageHeading } from '../components/PageHeading.tsx';
import { NextMatchWindow, RematchButtons, RematchStatus } from '../components/Rematch.tsx';
import { ResultCards } from '../components/ResultCards.tsx';
import { teamOf } from '../components/teams.ts';
import { WinNotice } from '../components/WinNotice.tsx';
import { useRoom } from '../room/useRoom.ts';
import { useMedia } from '../scene/useMedia.ts';

type Results = NonNullable<RoomState['results']>;
type ResultsPageProps = {
  state: RoomState;
  results: Results;
  myId: string;
  /** This page saw the match end, so the cards are dealt. After a refresh they are just there. */
  hasJustEnded: boolean;
  /** A rematch started without this player. They still see these results. */
  isLeftOut?: boolean;
};

/**
 * Who won, every score, one build's cards, and the rematch. The winner's cards come first.
 * In a Team duel, each team has one button and one build, and each card says who placed it.
 */
export function ResultsPage({ state, results, myId, hasJustEnded, isLeftOut = false }: ResultsPageProps) {
  const { config, choices } = useRoom();
  const nameOf = (id: string) => (id === myId ? 'You' : (state.players.find(({ playerId }) => playerId === id)?.username ?? 'Unknown player'));
  const tiles = results.teams ? teamTiles(results.teams, state, myId) : playerTiles(results, nameOf);
  const mine = tiles.find(({ builderIds }) => builderIds.includes(myId));
  // In a draw that you are a part of, your own cards come first.
  const first = mine?.isWinner ? mine : (tiles.find(({ isWinner }) => isWinner) ?? mine ?? tiles[0]);
  const [shownKey, setShownKey] = useState(first?.key ?? myId);
  const [hasChosen, setHasChosen] = useState(false);
  const [flagging, setFlagging] = useState<RoomState['selections'][number] | null>(null);
  const flagDialog = useRef<HTMLDialogElement>(null);
  const nextMatch = useRef<HTMLDialogElement>(null);

  const tileOf = (playerId: string) => tiles.find(({ builderIds }) => builderIds.includes(playerId));
  const teamName = (id: string) => (results.teams ? (tileOf(id) === mine ? 'your team' : (tileOf(id)?.label ?? '')) : id === myId ? 'your team' : `${nameOf(id)}’s team`);
  const kanjiOf = (key: string) => config?.attributes.find((attribute) => attribute.key === key)?.kanji ?? '';
  const shown = tiles.find(({ key }) => key === shownKey);
  const { title, text } = results.teams ? describeTeamEnd(results, tiles, mine) : describeEnd(results, results.winnerIds.map(nameOf));
  // A match played to the end had a vote before these results.
  const vote = state.vote && !state.vote.isOpen ? state.vote : null;
  const votesFor = (id: string) => vote?.counts.find(({ playerId }) => playerId === id)?.votes ?? null;
  const verdict = vote ? verdicts[vote.verdict] : '';
  // "Lowest score wins.", after a match played to the end. A walkover has no scores to compare.
  const hasNotice = results.endReason === 'completed' && Boolean(config?.winRules.find(({ key }) => key === state.settings.howToWin)?.notice);
  // "Your team wins" needs the smaller size to stay on one line on a phone.
  const isLong = title.length > (results.teams ? 12 : 14);
  const readyIds = isLeftOut ? [] : (state.rematch?.readyIds ?? []);
  const rematch = { state, myId, nameOf, isLeftOut, nextMatch };
  // On a desktop the rematch sits beside its buttons, so the cards keep their height.
  const isDesktop = useMedia('(min-width: 1024px)');

  return (
    <div
      className="absolute inset-x-0 top-0 grid min-h-svh grid-cols-[minmax(0,1fr)] grid-rows-[minmax(12px,1fr)_auto_minmax(236px,44svh)_48px] gap-y-2 p-3 pt-0 max-tablet:[@media(height<720px)]:grid-rows-[minmax(12px,1fr)_auto_minmax(236px,36svh)_48px] tablet:grid-rows-[minmax(28px,1fr)_auto_minmax(300px,44svh)_48px] tablet:gap-y-5 tablet:p-6 tablet:pt-0 desktop:min-h-[max(100svh,600px)] desktop:grid-rows-[auto_minmax(250px,1fr)_minmax(48px,auto)] desktop:gap-y-3 desktop:px-10 desktop:pt-[26px] desktop:pb-[22px]"
    >
      <div className="punched row-start-2 bg-card px-4 pt-7 pb-3 tablet:px-8 tablet:pt-10 tablet:pb-5 desktop:row-start-1 desktop:w-[clamp(560px,47vw,760px)]">
        <PageHeading className={`m-0 text-balance ${isLong ? 'text-[26px] tablet:text-[36px]' : 'text-[42px] tablet:text-[clamp(48px,9.4svh,76px)]'}`}>
          <span className="sr-only">Results: </span>
          {title}
        </PageHeading>
        {(text !== '' || verdict !== '' || hasNotice) && (
          <p className="mt-1.5 leading-snug">
            {hasNotice && <WinNotice state={state} />}
            {[text, verdict].filter(Boolean).join(' ')}
          </p>
        )}
        <ol
          className="mt-3 grid items-end gap-1.5 tablet:gap-2.5 desktop:mt-4"
          style={{ gridTemplateColumns: tiles.map(({ isWinner }) => `minmax(0, ${isWinner ? 1.4 : 1}fr)`).join(' ') }}
        >
          {tiles.map(({ key, label, members, isWinner, rank, score }) => (
            <li key={key} className="@container">
              <button
                type="button"
                data-name={label}
                data-ready={(!members && readyIds.includes(key)) || undefined}
                aria-pressed={key === shownKey}
                onClick={() => {
                  setHasChosen(true);
                  setShownKey(key);
                }}
                className={`${tile} ${isWinner ? 'py-2.5 tablet:py-4' : 'py-1.5 tablet:py-2'} ${key === shownKey ? 'border-purple bg-purple text-bg' : 'border-text bg-transparent text-text hover:border-highlight hover:text-highlight'}`}
              >
                <span className={`block font-display leading-[1.1] whitespace-nowrap ${isWinner ? 'text-[clamp(13px,20cqw,44px)]' : 'text-[clamp(13px,20cqw,30px)]'}`}>
                  {describeScore(score, rank)}
                  {score !== null && <span className="sr-only"> points</span>}
                </span>
                <span className="block truncate text-[14px] leading-tight font-bold tablet:text-[17px]" title={label}>
                  {/* First, so that a long name can't push it out of sight. */}
                  {!members && readyIds.includes(key) && <ReadyTick />}
                  {score !== null && `${rank}. `}
                  {label}
                </span>
                {members && (
                  // relative, so that it also clips the hidden text for screen readers.
                  <span className="relative block truncate text-[13px] leading-tight tablet:text-[14px]" title={members.map(({ name }) => name).join(' & ')}>
                    {members.map(({ playerId, name }, index) => (
                      <span key={playerId} data-member={name} data-ready={readyIds.includes(playerId) || undefined}>
                        {index > 0 && ' & '}
                        {readyIds.includes(playerId) && <ReadyTick />}
                        {name}
                      </span>
                    ))}
                  </span>
                )}
                {votesFor(key) !== null && (
                  <span className="block truncate text-[13px] leading-tight tablet:text-[14px]">{describeVotes(votesFor(key) ?? 0)}</span>
                )}
              </button>
            </li>
          ))}
        </ol>
        {/* The full name, because a long one doesn't fit on its button. */}
        <div className="mt-2.5 text-[14px] leading-tight text-text-2 desktop:mt-4 desktop:text-[16px]">
          <h2 className="m-0 mr-2 inline font-body text-[length:inherit] font-bold text-text" aria-live="polite">
            {shown === mine ? (results.teams ? 'Your team’s cards' : 'Your cards') : `${shown?.label ?? ''}’s cards`}
          </h2>
          {isLeftOut ? (
            <p className="inline">Choose a player to see theirs.</p>
          ) : (
            <p className="inline">
              {/* A phone has room for one line. Its player buttons already look like buttons. */}
              <span className="tablet:hidden">Tap a card if it feels wrong.</span>
              <span className="max-tablet:hidden">Choose a {results.teams ? 'team' : 'player'} to see theirs, or a card that feels wrong.</span>
            </p>
          )}
        </div>
        {!isDesktop && <RematchStatus {...rematch} />}
      </div>
      <div className="row-start-3 desktop:row-start-2 desktop:mx-[-14px] desktop:pb-4">
        <ResultCards
          key={shownKey}
          state={state}
          builderIds={shown?.builderIds ?? []}
          placerOf={results.teams ? nameOf : undefined}
          bestAttribute={shown?.bestAttribute ?? null}
          weakestAttribute={shown?.weakestAttribute ?? null}
          kanjiOf={kanjiOf}
          isDealt={hasJustEnded && !hasChosen}
          flags={choices?.flags}
          // A player the rematch left behind is no longer in the room, so they can't flag.
          onChoose={
            isLeftOut
              ? undefined
              : (pick) => {
                  setFlagging(pick);
                  flagDialog.current?.showModal();
                }
          }
        />
      </div>
      {/* Drawn once, so that moving the rematch's lines at a laptop's width doesn't close it. */}
      {!isLeftOut && <NextMatchWindow ref={nextMatch} state={state} myId={myId} />}
      <FlagDialog
        ref={flagDialog}
        pick={flagging}
        attributeName={state.attributes.find(({ key }) => key === flagging?.attributeKey)?.name ?? ''}
        team={flagging ? teamName(flagging.playerId) : ''}
      />
      <div className="row-start-4 desktop:row-start-3 desktop:flex desktop:items-center desktop:gap-8">
        {isDesktop && <RematchStatus {...rematch} />}
        <div className="desktop:ml-auto desktop:shrink-0">
          <RematchButtons {...rematch} />
        </div>
      </div>
    </div>
  );
}

const tile = 'm-0 block w-full cursor-pointer rounded-none border-0 border-t-2 px-1.5 text-left tablet:px-3';

function ReadyTick() {
  return (
    <>
      <span aria-hidden>✓ </span>
      <span className="sr-only">Ready to play again: </span>
    </>
  );
}

/** One button above the cards: a player's build, or a Team duel's team. */
type Tile = {
  /** The player's Id, or "team 1". */
  key: string;
  builderIds: string[];
  rank: number | null;
  score: number | null;
  bestAttribute: string | null;
  weakestAttribute: string | null;
  isWinner: boolean;
  /** "You", "Kabir", "Your team" or "Team 2". */
  label: string;
  /** A team's players, on the button's third line. Null without teams. */
  members: { playerId: string; name: string }[] | null;
};

const playerTiles = ({ ranking, winnerIds }: Results, nameOf: (id: string) => string): Tile[] =>
  ranking.map(({ playerId, ...entry }) => ({
    key: playerId,
    builderIds: [playerId],
    ...entry,
    isWinner: winnerIds.includes(playerId),
    label: nameOf(playerId),
    members: null,
  }));

/** Best first, as the server sends them. A team's players keep their real names: "Archit & Rin". */
function teamTiles(teams: NonNullable<Results['teams']>, state: RoomState, myId: string): Tile[] {
  const myTeam = teamOf(state, myId);
  return teams.map(({ team, playerIds, ...entry }) => ({
    key: `team ${team}`,
    builderIds: playerIds,
    ...entry,
    isWinner: entry.rank === 1,
    label: team === myTeam ? 'Your team' : `Team ${team}`,
    members: playerIds.map((playerId) => ({ playerId, name: state.players.find((player) => player.playerId === playerId)?.username ?? '' })),
  }));
}

function describeTeamEnd({ endReason }: Results, tiles: Tile[], mine: Tile | undefined): { title: string; text: string } {
  if (endReason === 'abandoned') return { title: 'Nobody wins', text: 'Everyone left the match.' };
  const winners = tiles.filter(({ isWinner }) => isWinner);
  if (winners.length > 1) return { title: 'It’s a draw', text: 'Both teams have the same score.' };
  const [winner] = winners;
  const title = winner === mine ? 'Your team wins' : `${winner?.label ?? ''} wins`;
  return { title, text: endReason === 'walkover' ? 'The other team left, so there are no scores.' : '' };
}

/** Whether most votes went to a winner. In a draw, a vote for any winner is right. */
const verdicts = {
  right: 'The vote got it right.',
  wrong: 'The vote got it wrong.',
  split: 'Split vote.',
  none: 'Nobody voted.',
};

const describeVotes = (votes: number) => (votes === 1 ? '1 vote' : `${votes} votes`);

/** The server sends 7342 for 73.42, because whole numbers keep draws exact. A walkover has no scores. */
function describeScore(score: number | null, rank: number | null): string {
  if (score !== null) return (score / 100).toFixed(2);
  return rank === null ? 'Left' : 'Won';
}

function describeEnd({ endReason }: Results, winners: string[]): { title: string; text: string } {
  if (endReason === 'abandoned') return { title: 'Nobody wins', text: 'Everyone left the match.' };
  if (winners.length > 1) return { title: 'It’s a draw', text: `${winners.slice(0, -1).join(', ')} and ${winners.at(-1)} have the same score.` };
  const [winner = ''] = winners;
  const title = winner === 'You' ? 'You win' : `${winner} wins`;
  return { title, text: endReason === 'walkover' ? 'Everyone else left, so there are no scores.' : '' };
}
