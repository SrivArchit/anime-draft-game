import type { PublicConfig, RoomState } from '@anime-draft/shared';
import { useRef, type ReactNode } from 'react';
import { useRoom } from '../room/useRoom.ts';
import { useMedia } from '../scene/useMedia.ts';
import { ActionButton } from './ActionButton.tsx';
import { Dialog, panelHeading } from './Dialog.tsx';
import { LeaveButton } from './LeaveButton.tsx';
import { HostSettings } from './LobbySettings.tsx';
import { LinkButton } from './LinkButton.tsx';
import { Problem } from './Problem.tsx';
import { modeOf } from './teams.ts';
import { useAction } from './useAction.ts';

// The rematch on the results page. The server decides who is ready, who is host and
// whether the rematch can start. This only shows what room_state says.

type RematchProps = {
  state: RoomState;
  myId: string;
  nameOf: (playerId: string) => string;
  /** A rematch started without this player. Their results are only a picture now. */
  isLeftOut: boolean;
};

/**
 * What the page shows about the rematch, read from room_state. The mode in /api/config
 * says how many players a match needs: 2 in Normal, all 4 in a Team duel.
 */
export function readRematch({ rematch, players, hostId, settings }: RoomState, myId: string, config: PublicConfig | null) {
  const mode = modeOf(config, (rematch?.settings ?? settings).mode);
  const minPlayers = mode?.minPlayers ?? 2;
  const readyIds = rematch?.readyIds ?? [];
  // Players in the ranking whose place is still held. Someone away for too long is offline.
  const hereIds = players
    .filter(({ status, connection }) => status === 'active' && connection !== 'offline')
    .map(({ playerId }) => playerId);
  const readyAndHere = players.filter(({ playerId, connection }) => readyIds.includes(playerId) && connection === 'connected');
  const isReady = readyIds.includes(myId);
  const isHost = hostId === myId;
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
  };
}

/** The next match's settings, and who is ready: in the results panel, or beside the buttons on a desktop. Everyone sees it change as it happens. */
export function RematchStatus({ state, myId, nameOf, isLeftOut }: RematchProps) {
  const { config } = useRoom();
  const dialog = useRef<HTMLDialogElement>(null);
  const { rematch } = state;
  if (!rematch && !isLeftOut) return null;
  const { readyIds, isReady, isHost, hasEnoughPlayers, canStart, missing, minPlayers, modeName } = readRematch(state, myId, config);
  const hostName = nameOf(state.hostId);

  function describe(): string {
    if (isLeftOut) return 'The rematch started without you.';
    if (!hasEnoughPlayers) return minPlayers > 2 ? `A ${modeName} rematch needs all ${minPlayers} players.` : 'Nobody else is here for a rematch.';
    if (readyIds.length === 0) return ''; // Play again says it all
    // You first, then the others in the order they pressed it.
    const names = [...readyIds].sort((a, b) => Number(b === myId) - Number(a === myId)).map(nameOf);
    const who = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
    const wants = names.length === 1 && names[0] !== 'You' ? 'wants' : 'want';
    const more = missing === 1 ? 'one more player' : `${missing} more players`;
    const waiting = isHost ? (isReady && !canStart ? ` Waiting for ${more}.` : '') : isReady ? ` Waiting for ${hostName} to start it.` : '';
    return `${who} ${wants} to play again.${waiting}`;
  }

  return (
    <section aria-labelledby="rematch-title" className="mt-2 border-t border-line pt-1.5 text-[14px] leading-tight tablet:mt-2.5 tablet:pt-2 desktop:m-0 desktop:border-0 desktop:p-0 desktop:text-[16px]">
      <h2 id="rematch-title" className="sr-only">
        Rematch
      </h2>
      {/* Someone left out has no next match here. */}
      {rematch && !isLeftOut && hasEnoughPlayers && config && (
        <p className="m-0 flex flex-wrap items-center gap-x-2">
          <span>
            <strong>Next match:</strong> {describeSettings(rematch.settings, config)}
          </span>
          {isHost && (
            <LinkButton type="button" onClick={() => dialog.current?.showModal()}>
              Change
            </LinkButton>
          )}
        </p>
      )}
      <p role="status" className="m-0 mt-0.5 text-text-2 empty:hidden tablet:mt-1">
        {describe()}
      </p>
      {isHost && config && rematch && (
        <Dialog ref={dialog} labelledBy="rematch-settings-title">
          <h2 id="rematch-settings-title" className={panelHeading}>
            Next match
          </h2>
          <div className="mt-5">
            <HostSettings state={state} config={config} />
          </div>
          {/* The list of anime can be longer than a phone, so Done stays at the bottom. */}
          <div className="sticky -bottom-6 -mx-6 -mb-6 mt-3 grid bg-card px-6 pt-3 pb-6">
            <ActionButton type="button" onClick={() => dialog.current?.close()}>
              Done
            </ActionButton>
          </div>
        </Dialog>
      )}
    </section>
  );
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

/** "15-second turns, all anime", or with the names of up to three anime. A rematch keeps its mode, so it isn't named. */
function describeSettings({ turnSeconds, animeCategories }: RoomState['settings'], config: PublicConfig): string {
  const names = config.animeCategories.filter(({ key }) => animeCategories.includes(key)).map(({ name }) => name);
  const turns = `${turnSeconds}-second turns`;
  if (names.length === config.animeCategories.length) return `${turns}, all anime`;
  if (names.length <= 3) return `${turns}, ${names.join(', ')}`;
  return `${turns}, ${names.slice(0, 2).join(', ')} and ${names.length - 2} more`;
}
