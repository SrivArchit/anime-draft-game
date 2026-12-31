import type { RoomState } from '@anime-draft/shared';
import { ActionButton } from '../components/ActionButton.tsx';
import { LobbyCards } from '../components/LobbyCards.tsx';
import { HostSettings, ModeChoice, SettingsList, WinRuleChoice } from '../components/LobbySettings.tsx';
import { PageHeading } from '../components/PageHeading.tsx';
import { Problem } from '../components/Problem.tsx';
import { RoomCode } from '../components/RoomCode.tsx';
import { Seats } from '../components/Seats.tsx';
import { useAction } from '../components/useAction.ts';
import { useRoom } from '../room/useRoom.ts';

export function LobbyPage({ state, myId }: { state: RoomState; myId: string }) {
  const { isConnected, config, startGame } = useRoom();
  const { problem, run } = useAction();
  const { players, hostId } = state;
  const isHost = hostId === myId;
  const host = players.find(({ playerId }) => playerId === hostId);

  return (
    <div className="absolute inset-x-0 top-0 min-h-svh">
      <LobbyCards categories={state.settings.animeCategories} />
      {/* In a narrow window the cards are above the panel. In a wide one they are on the right, at about two thirds.
          LobbyCards.tsx keeps them clear of the panel, so it uses the same sizes for it. */}
      <div className="relative flex min-h-svh flex-col px-4 pt-[19svh] pb-4 tablet:px-8 tablet:pt-[29svh] desktop:justify-center desktop:py-2 desktop:pl-[min(4.2vw,64px)]">
        <div data-lobby-panel className="punched w-full rounded-[3px] bg-card px-5 pt-7 pb-5 max-desktop:mx-auto max-desktop:max-w-[700px] tablet:px-9 desktop:pb-4 desktop:w-[min(60vw,850px)] desktop:[@media(height<800px)]:pt-6">
          <PageHeading className="sr-only">Lobby</PageHeading>
          <RoomCode code={state.roomCode} />
          {config && (
            <div className="mt-3 grid gap-3">
              <ModeChoice state={state} config={config} isHost={isHost} />
              <WinRuleChoice state={state} config={config} isHost={isHost} />
            </div>
          )}
          <div className="mt-3 mb-5 desktop:[@media(height<800px)]:mb-3">
            <Seats state={state} myId={myId} />
          </div>

          <h2 className="sr-only">Settings</h2>
          {!config && <p>Loading the settings…</p>}
          {config && isHost && <HostSettings state={state} config={config} />}
          {config && !isHost && <SettingsList state={state} config={config} />}

          {/* On a phone the button stays at the bottom of the screen, because the list of anime can be long.
              There, "contents" lets it stick to the whole panel instead of only this row. */}
          <div className="max-tablet:contents tablet:mt-4 tablet:grid tablet:grid-cols-[auto_1fr] tablet:items-center tablet:gap-x-6">
            {isHost ? (
              <div className="max-tablet:sticky max-tablet:bottom-0 max-tablet:-mx-5 max-tablet:mt-3 max-tablet:grid max-tablet:gap-2 max-tablet:bg-card max-tablet:px-5 max-tablet:py-3 tablet:contents">
                <div className="grid tablet:row-span-2">
                  <ActionButton type="button" disabled={!isConnected} onClick={() => void run(startGame)}>
                    Start match
                  </ActionButton>
                </div>
                <div className="text-highlight empty:hidden">
                  <Problem text={problem} />
                </div>
              </div>
            ) : (
              <p className="font-bold max-tablet:mt-5 max-tablet:mb-2">Waiting for {host?.username} to start the match.</p>
            )}
            <p className="max-w-[54ch] text-[15px] text-text-2">
              Keep this page open during the match. If you lock your phone or switch apps for about 20 seconds, you can
              forfeit.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
