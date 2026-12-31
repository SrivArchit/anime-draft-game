import type { RoomState, XpUpdate } from '@anime-draft/shared';
import { useRef, useState, type CSSProperties } from 'react';
import { ClashRounds } from '../components/ClashRounds.tsx';
import { Dialog, panelHeading } from '../components/Dialog.tsx';
import { FlagDialog } from '../components/FlagDialog.tsx';
import { LinkButton } from '../components/LinkButton.tsx';
import { LuckOrSkill } from '../components/LuckOrSkill.tsx';
import { PageHeading } from '../components/PageHeading.tsx';
import { ReactionBubbles } from '../components/Reactions.tsx';
import { NextMatchWindow, RematchButtons, RematchStatus } from '../components/Rematch.tsx';
import { ResultCards } from '../components/ResultCards.tsx';
import { teamOf } from '../components/teams.ts';
import { WinNotice } from '../components/WinNotice.tsx';
import { describeBadge, describeNewTitles, hasBadges } from '../components/xp.ts';
import { XpLine } from '../components/XpLine.tsx';
import { useRoom } from '../room/useRoom.ts';
import { useMedia } from '../scene/useMedia.ts';

type Results = NonNullable<RoomState['results']>;
type ResultsPageProps = {
  state: RoomState;
  results: Results;
  myId: string;
  /** What a finished match gave this player. Null for a guest, and until the server has saved it. */
  xpUpdate: XpUpdate | null;
  /** This page saw the match end, so the cards are dealt. After a refresh they are just there. */
  hasJustEnded: boolean;
  /** A rematch started without this player. They still see these results. */
  isLeftOut?: boolean;
};

/**
 * Who won, a signed-in player's XP, every score, "Luck or skill?", one build's cards, and the
 * rematch. The winner's cards come first. In a Team duel, each team has one button and one
 * build, and each card says who placed it.
 */
export function ResultsPage({ state, results, myId, xpUpdate, hasJustEnded, isLeftOut = false }: ResultsPageProps) {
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
  const roundsWindow = useRef<HTMLDialogElement>(null);
  const luckWindow = useRef<HTMLDialogElement>(null);

  const tileOf = (playerId: string) => tiles.find(({ builderIds }) => builderIds.includes(playerId));
  const teamName = (id: string) => (results.teams ? (tileOf(id) === mine ? 'your team' : (tileOf(id)?.label ?? '')) : id === myId ? 'your team' : `${nameOf(id)}’s team`);
  const kanjiOf = (key: string) => config?.attributes.find((attribute) => attribute.key === key)?.kanji ?? '';
  const shown = tiles.find(({ key }) => key === shownKey);
  const ending = results.teams ? describeTeamEnd(results, tiles, mine) : describeEnd(results, results.winnerIds.map(nameOf));
  const { title } = ending;
  // After a Clash, the line says how it was won, also in a draw. A walkover has no Clash.
  const text = results.rounds ? describeClash(tiles) : ending.text;
  const sideOf = (id: string) => (results.teams ? (tileOf(id) === mine ? 'Your team' : (tileOf(id)?.label ?? '')) : nameOf(id));
  // A match played to the end had a vote before these results.
  const vote = state.vote && !state.vote.isOpen ? state.vote : null;
  const votesFor = (id: string) => vote?.counts.find(({ playerId }) => playerId === id)?.votes ?? null;
  const verdict = vote ? verdicts[vote.verdict] : '';
  // "Lowest score wins.", after a match played to the end. A walkover has no scores to compare.
  // After a Clash, the rounds already said how this match was won.
  const hasNotice = results.endReason === 'completed' && !results.rounds && Boolean(config?.winRules.find(({ key }) => key === state.settings.howToWin)?.notice);
  // "Your team wins" needs the smaller size to stay on one line on a phone. Every team's title
  // uses it, so "Team 2 wins" looks the same, and stays on one line on a laptop.
  const isLong = title.length > (results.teams ? 10 : 14);
  const readyIds = isLeftOut ? [] : (state.rematch?.readyIds ?? []);
  const rematch = { state, myId, nameOf, isLeftOut, nextMatch };
  // On a desktop the rematch sits beside its buttons, so the cards keep their height.
  const isDesktop = useMedia('(min-width: 1024px)');
  const chooseToFlag = isLeftOut
    ? undefined
    : (pick: RoomState['selections'][number]) => {
        roundsWindow.current?.close();
        setFlagging(pick);
        flagDialog.current?.showModal();
      };
  // A guest gets no XP, and a match that everyone left gives none. The news can still be about the match before.
  const hasXp = Boolean(state.players.find(({ playerId }) => playerId === myId)?.rank) && results.endReason !== 'abandoned';
  const rounds = results.rounds && <ClashRounds state={state} rounds={results.rounds} sideOf={sideOf} flags={choices?.flags} onChoose={chooseToFlag} />;
  // Null after a walkover. Someone who left early isn't in it.
  const luckOrSkill = results.luckOrSkill && <LuckOrSkill state={state} results={results} explained={results.luckOrSkill} sideOf={sideOf} />;
  // A laptop has room for it beside the scores. Everywhere else this opens it: at the end of
  // the line under the title, or beside the title when there is no such line.
  // Beside the title it is close to the buttons in the corner. The XP under it takes no taps, so its tap area goes there.
  const hasLine = text !== '' || verdict !== '' || hasNotice;
  const luckLink = luckOrSkill && !isDesktop && (
    <LinkButton type="button" isInline reachesDown={!hasLine && hasXp} onClick={() => luckWindow.current?.showModal()}>
      Luck or skill?
    </LinkButton>
  );

  const xp = xpUpdate?.matchNumber === state.matchNumber ? xpUpdate : null;
  // By the name of whoever's cards show, because the score buttons are too narrow for them.
  const showsBadges = hasBadges(state);
  const badges = state.players
    .filter(({ playerId }) => shown?.builderIds.includes(playerId))
    .map((player) => ({ name: player.username, badge: describeBadge(config, player) }))
    .filter(({ badge }) => badge !== '')
    .map(({ name, badge }) => (results.teams ? `${name}: ${badge}.` : `${badge}.`))
    .join(' ');
  // These lines make the panel taller, and the cards give up the room for them.
  // On a phone, two or three new titles take a second line.
  const newTitleLines = hasXp && xp && describeNewTitles(config, xp) ? Math.min(xp.newTitles.length, 2) : 0;
  const addedPx = (hasXp ? 28 : 0) + (showsBadges ? 18 : 0) + newTitleLines * 20;
  // The lowest that the cards may get. A line about new titles is rare, so they give up all of its height.
  const lessPx = (hasXp ? 14 : 0) + (showsBadges ? 9 : 0) + newTitleLines * 24;
  const added: CSSProperties & Record<'--added' | '--less', string> = { '--added': `${addedPx}px`, '--less': `${lessPx}px` };
  const titleSize = hasXp
    ? 'text-[42px] max-tablet:[@media(height<720px)]:text-[34px] tablet:text-[clamp(44px,7svh,76px)]'
    : 'text-[42px] tablet:text-[clamp(48px,9.4svh,76px)]';

  return (
    <div
      style={added}
      // On phones and tablets the cards take 44% of the height, or what the tallest panel leaves
      // over if that is less. 440px and 556px are everything but the cards, without what is added.
      className="absolute inset-x-0 top-0 grid min-h-svh grid-cols-[minmax(0,1fr)] grid-rows-[minmax(12px,1fr)_auto_minmax(calc(236px-var(--less)),min(44svh,100svh-440px-var(--added)))_48px] gap-y-2 p-3 pt-0 tablet:grid-rows-[minmax(28px,1fr)_auto_minmax(calc(300px-var(--less)),min(44svh,100svh-556px-var(--added)))_48px] tablet:gap-y-5 tablet:p-6 tablet:pt-0 desktop:min-h-[max(100svh,600px)] desktop:grid-rows-[auto_minmax(calc(250px-var(--less)),1fr)_minmax(48px,auto)] desktop:gap-y-3 desktop:px-10 desktop:pt-[26px] desktop:pb-[22px]"
    >
      <div className="row-start-2 desktop:row-start-1 desktop:flex desktop:gap-6">
        <div className="punched bg-card px-4 pt-7 pb-3 max-tablet:[@media(height<720px)]:pb-2 tablet:px-8 tablet:pt-10 tablet:pb-5 desktop:w-[clamp(560px,47vw,760px)] desktop:shrink-0">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <PageHeading className={`m-0 min-w-0 text-balance ${isLong ? 'text-[26px] tablet:text-[36px]' : titleSize}`}>
              <span className="sr-only">Results: </span>
              {title}
            </PageHeading>
            {!hasLine && luckLink}
          </div>
          {hasLine && (
            <p className="mt-1.5 leading-snug">
              {hasNotice && <WinNotice state={state} />}
              {[text, verdict].filter(Boolean).join(' ')}
              {/* A laptop shows the rounds beside the cards. */}
              {results.rounds && !isDesktop && (
                <>
                  {' '}
                  <LinkButton type="button" isInline onClick={() => roundsWindow.current?.showModal()}>
                    See the rounds
                  </LinkButton>
                </>
              )}
              {luckLink && <> {luckLink}</>}
            </p>
          )}
          {hasXp && <XpLine update={xp} />}
          <ol
            className={`mt-3 grid items-end gap-1.5 tablet:gap-2.5 desktop:mt-4 ${hasXp ? 'max-tablet:[@media(height<720px)]:mt-2' : ''}`}
            style={{ gridTemplateColumns: tiles.map(({ isWinner }) => `minmax(0, ${isWinner ? 1.4 : 1}fr)`).join(' ') }}
          >
            {tiles.map(({ key, builderIds, label, members, isWinner, rank, score, roundsWon }) => (
              <li key={key} className="relative @container">
                {/* An emoji pops up on the button's top right corner, outside it, so nothing inside moves. */}
                {!isLeftOut && <ReactionBubbles playerIds={builderIds} withNames={members !== null} className="absolute -top-4 right-1 z-10" />}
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
                  {roundsWon === null ? (
                    <span className={`block font-display leading-[1.1] whitespace-nowrap ${isWinner ? 'text-[clamp(13px,20cqw,44px)]' : 'text-[clamp(13px,20cqw,30px)]'}`}>
                      {describeScore(score, rank)}
                      {score !== null && <span className="sr-only"> points</span>}
                    </span>
                  ) : (
                    // After a Clash, the rounds won are the big number, and the score is smaller beside it.
                    <span className="flex min-w-0 items-baseline gap-x-1.5">
                      <span data-rounds className={`block font-display leading-[1.1] whitespace-nowrap ${isWinner ? 'text-[clamp(13px,20cqw,44px)]' : 'text-[clamp(13px,20cqw,30px)]'}`}>
                        {roundsWon}
                        <span className="sr-only"> {roundsWon === 1 ? 'round' : 'rounds'} won,</span>
                      </span>
                      <span data-score className="min-w-0 truncate text-[13px] leading-tight tablet:text-[14px]">
                        {describeScore(score, rank)}
                        {/* A narrow button has room only for the number. */}
                        {score !== null && <span className="[@container(width<120px)]:sr-only"> points</span>}
                      </span>
                    </span>
                  )}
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
          {/* The full name, because a long one doesn't fit on its button. With ranks in the room, a
              phone always keeps two lines for it, or the buttons above would move when a guest's cards show. */}
          <div className={`mt-2.5 text-[14px] leading-tight text-text-2 max-tablet:[@media(height<720px)]:mt-2 desktop:mt-4 desktop:text-[16px] ${showsBadges ? 'max-tablet:min-h-[2.5em]' : ''}`}>
            <h2 className="m-0 mr-2 inline font-body text-[length:inherit] font-bold text-text" aria-live="polite">
              {shown === mine ? (results.teams ? 'Your team’s cards' : 'Your cards') : `${shown?.label ?? ''}’s cards`}
            </h2>
            {badges && (
              <span data-badges className="mr-2 text-text">
                {badges}
              </span>
            )}
            {isLeftOut ? (
              <p className="inline">Choose a player to see theirs.</p>
            ) : (
              <p className="inline">
                {/* A phone has room for one line. Its player buttons already look like buttons. */}
                <span className="tablet:hidden">Tap a card if it feels wrong.</span>
                <span className="max-tablet:hidden">
                  {showsBadges ? 'Choose a card that feels wrong.' : `Choose a ${results.teams ? 'team' : 'player'} to see theirs, or a card that feels wrong.`}
                </span>
              </p>
            )}
          </div>
          {!isDesktop && <RematchStatus {...rematch} />}
        </div>
        {luckOrSkill && isDesktop && (
          // contain:size, so that it is always as tall as the panel beside it. It clears the two buttons at the top right.
          <aside aria-labelledby="luck-title" className="punched flex w-[clamp(272px,25vw,380px)] flex-col bg-card px-4 pt-7 pb-2 [contain:size]">
            <h2 id="luck-title" className="m-0 text-[20px] leading-[1.1]">
              Luck or skill?
            </h2>
            {/* On a very low window, or with 4 long names, it scrolls inside. */}
            <div className="mt-2 min-h-0 flex-1 overflow-y-auto">{luckOrSkill}</div>
          </aside>
        )}
      </div>
      <div
        className={`row-start-3 desktop:row-start-2 desktop:mx-[-14px] desktop:pb-4 ${results.rounds ? 'desktop:grid desktop:grid-cols-[minmax(0,1fr)_clamp(280px,24vw,360px)] desktop:gap-6' : ''}`}
      >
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
          onChoose={chooseToFlag}
        />
        {rounds && isDesktop && (
          // contain:size, so that a long list never makes the page taller: the cards decide the height.
          <aside aria-labelledby="rounds-title" className="punched flex min-h-0 flex-col bg-card px-4 pt-7 pb-2 [contain:size]">
            <h2 id="rounds-title" className="m-0 text-[20px] leading-[1.1]">
              The rounds
            </h2>
            {/* The page never scrolls. With 10 rounds on a low window, the list does. */}
            <div className="mt-2 min-h-0 flex-1 overflow-y-auto">{rounds}</div>
          </aside>
        )}
      </div>
      {rounds && !isDesktop && (
        <Dialog ref={roundsWindow} labelledBy="rounds-window-title">
          <h2 id="rounds-window-title" className={panelHeading}>
            The rounds
          </h2>
          <p className="mt-1 text-[14px] text-text-2">In the order they were fought. Tap a face if it feels wrong.</p>
          <div className="mt-3">{rounds}</div>
          <div className="mt-4">
            <LinkButton type="button" onClick={() => roundsWindow.current?.close()}>
              Close
            </LinkButton>
          </div>
        </Dialog>
      )}
      {luckOrSkill && !isDesktop && (
        <Dialog ref={luckWindow} labelledBy="luck-window-title">
          <h2 id="luck-window-title" className={panelHeading}>
            Luck or skill?
          </h2>
          <div className="mt-3">{luckOrSkill}</div>
          <div className="mt-4">
            <LinkButton type="button" onClick={() => luckWindow.current?.close()}>
              Close
            </LinkButton>
          </div>
        </Dialog>
      )}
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
  /** After a Clash. Null otherwise. */
  roundsWon: number | null;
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

/**
 * How a Clash was won: "4 rounds to 3.", or by the score when the rounds were equal. In a
 * Normal match the forfeited players have no rounds, so they don't count.
 */
function describeClash(tiles: Tile[]): string {
  const counted = tiles.filter(({ roundsWon }) => roundsWon !== null);
  const winners = counted.filter(({ isWinner }) => isWinner);
  const most = Math.max(...counted.map(({ roundsWon }) => roundsWon ?? 0));
  const leaders = counted.filter(({ roundsWon }) => roundsWon === most);
  if (winners.length > 1) return 'Same rounds won, and the same score.';
  if (leaders.length > 1) return 'Equal rounds won, so the higher score wins.';
  const rounds = (count: number) => `${count} ${count === 1 ? 'round' : 'rounds'}`;
  if (counted.length === 2) return `${rounds(most)} to ${counted.find(({ roundsWon }) => roundsWon !== most)?.roundsWon ?? 0}.`;
  return `Most rounds won: ${rounds(most)}.`;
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
