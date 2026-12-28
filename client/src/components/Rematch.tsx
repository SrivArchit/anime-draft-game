import type { PublicConfig, RoomState } from '@anime-draft/shared';
import { Fragment, type ReactNode, type RefObject } from 'react';
import { useRoom } from '../room/useRoom.ts';
import { useMedia } from '../scene/useMedia.ts';
import { ActionButton } from './ActionButton.tsx';
import { Dialog, panelHeading } from './Dialog.tsx';
import { LeaveButton } from './LeaveButton.tsx';
import { HostSettings, ModeChoice, modeOptions, seatsName, WinRuleChoice } from './LobbySettings.tsx';
import { LinkButton } from './LinkButton.tsx';
import { Problem } from './Problem.tsx';
import { modeOf, teams as teamNumbers, type Team } from './teams.ts';
import { useAction } from './useAction.ts';

// The rematch on the results page. The server decides who is ready, who is host and
// whether the rematch can start. This only shows what room_state says.

type NextTeams = NonNullable<NonNullable<RoomState['rematch']>['teams']>;

type RematchProps = {
  state: RoomState;
  myId: string;
  nameOf: (playerId: string) => string;
  /** A rematch started without this player. Their results are only a picture now. */
  isLeftOut: boolean;
};

/**
 * What the page shows about the rematch, read from room_state. The mode in /api/config
 * says how many players a match needs: 2 in Normal, all 4 in a Team duel. A mode that
 * fills every seat, such as a Mega draft, needs as many as the next match has seats.
 */
export function readRematch({ rematch, players, hostId, settings }: RoomState, myId: string, config: PublicConfig | null) {
  const next = rematch?.settings ?? settings;
  const mode = modeOf(config, next.mode);
  const minPlayers = mode?.fillsEverySeat ? next.maxPlayers : (mode?.minPlayers ?? 2);
  const readyIds = rematch?.readyIds ?? [];
  // Players in the ranking whose place is still held. Someone away for too long is offline.
  const hereIds = players
    .filter(({ status, connection }) => status === 'active' && connection !== 'offline')
    .map(({ playerId }) => playerId);
  const readyAndHere = players.filter(({ playerId, connection }) => readyIds.includes(playerId) && connection === 'connected');
  const isReady = readyIds.includes(myId);
  const isHost = hostId === myId;
  // The other modes the host may choose now. The server works them out.
  const otherModes = (rematch?.modes ?? []).slice(1).map((key) => modeOf(config, key)?.name ?? '');
  // A Mega draft of 2 against 2 with only 2 players here can become 1 against 1.
  const smaller = mode?.fillsEverySeat && hereIds.length < minPlayers && mode.seats.includes(hereIds.length) ? seatsName(hereIds.length, true) : null;
  return {
    readyIds,
    isReady,
    isHost,
    hasEnoughPlayers: hereIds.length >= minPlayers,
    canStart: isHost && isReady && readyAndHere.length >= minPlayers,
    /** How many more ready players the host needs. */
    missing: Math.max(0, minPlayers - readyAndHere.length),
    minPlayers,
    modeName: mode?.name ?? '',
    otherModes,
    smaller,
  };
}

type RematchStatusProps = RematchProps & {
  /** The host's Next match window. The results page draws it once, see NextMatchWindow. */
  nextMatch: RefObject<HTMLDialogElement | null>;
};

/** The next match's settings, and who is ready: in the results panel, or beside the buttons on a desktop. Everyone sees it change as it happens. */
export function RematchStatus({ state, myId, nameOf, isLeftOut, nextMatch }: RematchStatusProps) {
  const { config } = useRoom();
  const { rematch } = state;
  if (!rematch && !isLeftOut) return null;
  const { readyIds, isReady, isHost, hasEnoughPlayers, canStart, missing, minPlayers, modeName, otherModes, smaller } = readRematch(state, myId, config);
  const hostName = nameOf(state.hostId);
  // With too few players for this mode, the host may still choose another.
  const canChange = hasEnoughPlayers || otherModes.length > 0;

  /** The sentences under the next match. Some only show from tablets up, where there is room. */
  function describe(): Sentence[] {
    if (isLeftOut) return [{ text: 'The rematch started without you.' }];
    if (!hasEnoughPlayers && minPlayers > 2) {
      const change = smaller ? ` You can make it ${smaller}.` : otherModes[0] ? ` You can change it to ${otherModes[0]}.` : '';
      const instead = isHost ? change : '';
      return [{ text: `A ${modeName} rematch needs all ${minPlayers} players.${instead}` }];
    }
    if (!hasEnoughPlayers) return [{ text: 'Nobody else is here for a rematch.' }];
    // You first, then the others in the order they pressed it.
    const names = [...readyIds].sort((a, b) => Number(b === myId) - Number(a === myId)).map(nameOf);
    const who = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
    const wants = names.length === 1 && names[0] !== 'You' ? 'wants' : 'want';
    // Nobody ready: Play again says it all.
    const ready = names.length === 0 ? '' : `${who} ${wants} to play again.`;
    const more = missing === 1 ? 'one more player' : `${missing} more players`;
    const waiting = isHost ? (isReady && !canStart ? `Waiting for ${more}.` : '') : isReady ? `Waiting for ${hostName} to start it.` : '';
    if (!rematch?.teams) return [{ text: [ready, waiting].filter(Boolean).join(' ') }];

    // A phone shows one sentence, because the team buttons above already tick who is ready.
    const wish = describeWishes(rematch.teams, myId, nameOf);
    return [
      { text: ready, isWide: true },
      { text: wish },
      { text: waiting, isWide: wish !== '' },
    ];
  }

  return (
    <section aria-labelledby="rematch-title" className="mt-2 border-t border-line pt-1.5 text-[14px] leading-tight max-tablet:[@media(height<720px)]:mt-1.5 max-tablet:[@media(height<720px)]:pt-1 tablet:mt-2.5 tablet:pt-2 desktop:m-0 desktop:border-0 desktop:p-0 desktop:text-[16px]">
      <h2 id="rematch-title" className="sr-only">
        Rematch
      </h2>
      {/* Someone left out has no next match here. */}
      {rematch && !isLeftOut && canChange && config && (
        <p className="m-0 flex flex-wrap items-center gap-x-2">
          <span>
            {/* "Next:" on a phone, so Change still fits beside a longer line. A screen reader hears all of it. */}
            <strong>
              Next<span className="max-tablet:sr-only"> match</span>:
            </strong>{' '}
            {describeSettings(rematch.settings, config, state.settings.mode)}
          </span>
          {isHost && (
            <LinkButton type="button" isInline onClick={() => nextMatch.current?.showModal()}>
              Change
            </LinkButton>
          )}
        </p>
      )}
      {/* Only while the teams can play. With a player missing, the host's way out matters more. */}
      {rematch?.teams && !isLeftOut && hasEnoughPlayers && <TeamsForNext teams={rematch.teams} myId={myId} nameOf={nameOf} />}
      <p role="status" className="m-0 mt-0.5 text-text-2 empty:hidden tablet:mt-1">
        {describe()
          .filter(({ text }) => text !== '')
          .map(({ text, isWide }, index) => (
            // A screen reader still says the sentences that a phone leaves out.
            <span key={text} className={isWide ? 'max-tablet:sr-only' : undefined}>
              {index > 0 && ' '}
              {text}
            </span>
          ))}
      </p>
    </section>
  );
}

type NextMatchWindowProps = { state: RoomState; myId: string; ref: RefObject<HTMLDialogElement | null> };

/**
 * The host's window for the next match's mode, seats, turn time and anime. The results page
 * draws it once, outside the part that moves to the buttons at a laptop's width, so it stays
 * open when a tablet turns or a window is resized. RematchStatus's Change link opens it.
 */
export function NextMatchWindow({ state, myId, ref }: NextMatchWindowProps) {
  const { config } = useRoom();
  if (state.hostId !== myId || !config || !state.rematch) return null;
  return (
    <Dialog ref={ref} labelledBy="rematch-settings-title">
      <h2 id="rematch-settings-title" className={panelHeading}>
        Next match
      </h2>
      <div className="mt-5 grid gap-3">
        {/* Only when there is a mode to choose, or the host has changed it. */}
        {modeOptions(state, config).length > 1 && <ModeChoice state={state} config={config} isHost isInWindow />}
        <WinRuleChoice state={state} config={config} isHost isInWindow />
        <HostSettings state={state} config={config} />
      </div>
      {/* The list of anime can be longer than a phone, so Done stays at the bottom. */}
      <div className="sticky -bottom-6 -mx-6 -mb-6 mt-3 grid bg-card px-6 pt-3 pb-6">
        <ActionButton type="button" onClick={() => ref.current?.close()}>
          Done
        </ActionButton>
      </div>
    </Dialog>
  );
}

type Sentence = { text: string; /** Only from tablets up. */ isWide?: boolean };

/**
 * In a Team duel rematch: the next match's teams on one line, as they change, and the link
 * to switch. You move at once if the other team has a free place. If it is full, you wait
 * until someone there asks too, and then you swap. The status under it says who is waiting.
 */
function TeamsForNext({ teams, myId, nameOf }: { teams: NextTeams; myId: string; nameOf: (playerId: string) => string }) {
  const { isConnected, switchTeam } = useRoom();
  const { problem, run } = useAction();
  const me = teams.find(({ playerId }) => playerId === myId);
  const other: Team = me?.team === 1 ? 2 : 1;
  const membersOf = (team: Team) =>
    teams
      .filter((seat) => seat.team === team)
      .map(({ playerId }) => nameOf(playerId))
      .join(' & ') || 'nobody yet';

  return (
    <div className="tablet:mt-1">
      <div className="flex items-center gap-x-2">
        {/* One line. A long name is cut short, as on the team buttons above. */}
        <p className="m-0 min-w-0 truncate" title={teamNumbers.map((team) => `Team ${team}: ${membersOf(team)}`).join(' · ')}>
          {teamNumbers.map((team, index) => (
            <Fragment key={team}>
              {index > 0 && ' · '}
              <strong>Team {team}:</strong> {membersOf(team)}
            </Fragment>
          ))}
        </p>
        {me && (
          <span className="shrink-0">
            {me.wantsToSwitch ? (
              <LinkButton type="button" disabled={!isConnected} onClick={() => void run(() => switchTeam(false))}>
                Stay in Team {me.team}
              </LinkButton>
            ) : (
              <LinkButton type="button" aria-label={`Switch to Team ${other}`} disabled={!isConnected} onClick={() => void run(() => switchTeam(true))}>
                <Short short="Switch" long={`Switch to Team ${other}`} />
              </LinkButton>
            )}
          </span>
        )}
      </div>
      <div className="font-bold text-highlight empty:hidden">
        <Problem text={problem} />
      </div>
    </div>
  );
}

/** Who waits to switch teams. They are all in one team, because two who wait on both sides swap at once. */
function describeWishes(teams: NextTeams, myId: string, nameOf: (playerId: string) => string): string {
  const waiting = teams.filter(({ wantsToSwitch }) => wantsToSwitch);
  const [first] = waiting;
  if (!first) return '';
  const to = first.team === 1 ? 2 : 1;
  if (waiting.some(({ playerId }) => playerId === myId)) return `Waiting for someone in Team ${to} to switch with you.`;
  const names = waiting.map(({ playerId }) => nameOf(playerId));
  const who = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  return `${who} ${names.length === 1 ? 'wants' : 'want'} to switch to Team ${to}.`;
}

/** The row of buttons under the cards. Play again is the main one. */
export function RematchButtons({ state, myId, isLeftOut }: RematchProps) {
  const { isConnected, config, setReady, startRematch, makeNewRoom, goToStart } = useRoom();
  const { problem, run } = useAction();
  const { isReady, hasEnoughPlayers, canStart } = readRematch(state, myId, config);
  const username = state.players.find(({ playerId }) => playerId === myId)?.username ?? '';
  const newRoom = (
    <Main>
      <ActionButton type="button" disabled={!isLeftOut && !isConnected} onClick={() => void run(() => makeNewRoom(username))}>
        Make a new room
      </ActionButton>
    </Main>
  );

  if (isLeftOut) {
    return (
      <Row problem={problem}>
        <ActionButton type="button" outlined onClick={goToStart}>
          Back to start
        </ActionButton>
        {newRoom}
      </Row>
    );
  }

  const leave = <LeaveButton label={<Short short="Leave" long="Leave room" />} isOutlined />;
  if (!state.rematch || !hasEnoughPlayers) {
    return (
      <Row problem={problem}>
        {leave}
        {state.rematch && newRoom}
      </Row>
    );
  }

  return (
    <Row problem={problem}>
      {leave}
      {isReady ? (
        <ActionButton type="button" outlined aria-pressed disabled={!isConnected} onClick={() => void run(() => setReady(false))}>
          I’m not ready
        </ActionButton>
      ) : (
        <Main>
          <ActionButton type="button" disabled={!isConnected} onClick={() => void run(() => setReady(true))}>
            Play again
          </ActionButton>
        </Main>
      )}
      {canStart && (
        <Main>
          <ActionButton type="button" disabled={!isConnected} onClick={() => void run(startRematch)}>
            Start rematch
          </ActionButton>
        </Main>
      )}
    </Row>
  );
}

/** On a phone the buttons share the width, and the main one takes what is left. */
function Row({ problem, children }: { problem: string | null; children: ReactNode }) {
  return (
    <div className="relative flex gap-3 desktop:justify-end [&>p]:absolute [&>p]:right-0 [&>p]:bottom-full [&>p]:mb-2 [&>p]:bg-bg [&>p]:px-3 [&>p]:py-1 [&>p]:font-bold [&>p]:text-highlight">
      {children}
      <Problem text={problem} />
    </div>
  );
}

const Main = ({ children }: { children: ReactNode }) => <div className="grid flex-1 desktop:flex-none">{children}</div>;

/** A shorter label on phones. Only the one that shows is on the page, so it is also the button's name. */
function Short({ short, long }: { short: string; long: string }) {
  return useMedia('(min-width: 620px)') ? long : short;
}

/**
 * "15-second turns, all anime", or with the names of up to three anime. The mode is named
 * only when the host has changed it from the one just played: "Normal, 15-second turns, …".
 * A mode with a choice of sides names them too: "1 against 1, 20-second turns, …". The way
 * to win is named unless it is the usual one, the first: "Lowest score, 15-second turns, …".
 */
function describeSettings({ mode, howToWin, maxPlayers, turnSeconds, animeCategories }: RoomState['settings'], config: PublicConfig, played: string): string {
  const names = config.animeCategories.filter(({ key }) => animeCategories.includes(key)).map(({ name }) => name);
  const next = modeOf(config, mode);
  const sides = next?.fillsEverySeat && next.seats.length > 1 ? seatsName(maxPlayers, true) : null;
  const winRule = howToWin === config.winRules[0]?.key ? null : config.winRules.find(({ key }) => key === howToWin)?.name;
  const turns = [mode === played ? null : (next?.name ?? ''), sides, winRule, `${turnSeconds}-second turns`].filter(Boolean).join(', ');
  if (names.length === config.animeCategories.length) return `${turns}, all anime`;
  if (names.length <= 3) return `${turns}, ${names.join(', ')}`;
  return `${turns}, ${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;
}
