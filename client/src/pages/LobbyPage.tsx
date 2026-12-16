import type { PublicConfig, RoomState } from '@anime-draft/shared';
import { CopyField } from '../components/CopyField.tsx';
import { LeaveButton } from '../components/LeaveButton.tsx';
import { NoticeText } from '../components/NoticeText.tsx';
import { PageHeading } from '../components/PageHeading.tsx';
import { Problem } from '../components/Problem.tsx';
import { PlayerStatus } from '../components/Profiles.tsx';
import { useAction } from '../components/useAction.ts';
import { inviteLink, isLinkOnlyForThisComputer, useRoom } from '../room/useRoom.ts';

export function LobbyPage({ state, myId }: { state: RoomState; myId: string }) {
  const { isConnected, config, startGame } = useRoom();
  const { problem, run } = useAction();
  const { roomCode, players, settings, hostId } = state;
  const isHost = hostId === myId;
  const host = players.find(({ playerId }) => playerId === hostId);

  return (
    <>
      <PageHeading>Lobby</PageHeading>
      <CopyField label="Room code" value={roomCode} />
      <CopyField label="Invite link" value={inviteLink(roomCode)} />
      {isLinkOnlyForThisComputer && <p>This link only works on this computer. Other devices can't open it.</p>}
      <p>
        <strong>
          Keep this page open during the match. If you lock your phone or switch apps for about 20 seconds, you can
          forfeit.
        </strong>
      </p>

      <h2>
        Players ({players.length} of {settings.maxPlayers})
      </h2>
      <ul>
        {players.map((player) => (
          <li key={player.playerId}>
            {player.username}
            {player.playerId === myId && ' (you)'}
            {player.playerId === hostId && ' (host)'}
            <PlayerStatus player={player} />
          </li>
        ))}
      </ul>
      <NoticeText />

      <h2>Settings</h2>
      {!config && <p>Loading the settings…</p>}
      {config && isHost && <HostSettings state={state} config={config} />}
      {config && !isHost && <SettingsList state={state} config={config} />}

      {isHost ? (
        <p>
          <button type="button" disabled={!isConnected} onClick={() => void run(startGame)}>
            Start match
          </button>
        </p>
      ) : (
        <p>Waiting for {host?.username} to start the match.</p>
      )}
      <Problem text={problem} />
      <LeaveButton label="Leave room" />
    </>
  );
}

type SettingsProps = { state: RoomState; config: PublicConfig };

function HostSettings({ state: { settings, players }, config }: SettingsProps) {
  const { isConnected, changeSettings, chooseCategories, chosenCategories, categoryProblem } = useRoom();
  const { problem, run } = useAction();
  const { lobbyOptions, animeCategories } = config;
  const chosen = chosenCategories ?? settings.animeCategories;
  const allKeys = animeCategories.map(({ key }) => key);

  const toggle = (key: string) =>
    chooseCategories(chosen.includes(key) ? chosen.filter((other) => other !== key) : [...chosen, key]);

  return (
    <>
      <p>
        <label htmlFor="seats">Players</label>{' '}
        <select
          id="seats"
          value={settings.maxPlayers}
          disabled={!isConnected}
          onChange={(event) => void run(() => changeSettings({ maxPlayers: Number(event.target.value) }))}
        >
          {lobbyOptions.maxPlayers.map((seats) => (
            <option key={seats} value={seats} disabled={seats < players.length}>
              {seats}
            </option>
          ))}
        </select>
      </p>
      <p>
        <label htmlFor="seconds">Seconds for each turn</label>{' '}
        <select
          id="seconds"
          value={settings.turnSeconds}
          disabled={!isConnected}
          onChange={(event) => void run(() => changeSettings({ turnSeconds: Number(event.target.value) }))}
        >
          {lobbyOptions.turnSeconds.map((seconds) => (
            <option key={seconds} value={seconds}>
              {seconds}
            </option>
          ))}
        </select>
      </p>
      <Problem text={problem} />

      <fieldset disabled={!isConnected}>
        <legend>Anime</legend>
        <label>
          <input
            type="checkbox"
            checked={chosen.length === allKeys.length}
            onChange={() => chooseCategories(chosen.length === allKeys.length ? [] : allKeys)}
          />{' '}
          All anime
        </label>
        {animeCategories.map(({ key, name, characterCount }) => (
          <div key={key}>
            <label>
              <input type="checkbox" checked={chosen.includes(key)} onChange={() => toggle(key)} /> {name} (
              {characterCount})
            </label>
          </div>
        ))}
        <p>The numbers are characters. A match needs at least {lobbyOptions.minPoolSize}.</p>
        {chosen.length === 0 && <p role="status">Choose at least one anime.</p>}
        <Problem text={categoryProblem} />
      </fieldset>
    </>
  );
}

function SettingsList({ state: { settings }, config }: SettingsProps) {
  const names = config.animeCategories.filter(({ key }) => settings.animeCategories.includes(key));
  return (
    <ul>
      <li>Players: up to {settings.maxPlayers}</li>
      <li>Seconds for each turn: {settings.turnSeconds}</li>
      <li>Anime: {names.map(({ name }) => name).join(', ')}</li>
    </ul>
  );
}
