import { ConnectionStatus } from './components/ConnectionStatus.tsx';
import { OtherRoom } from './components/OtherRoom.tsx';
import { useShownRoom } from './components/useShownRoom.ts';
import { DraftPage } from './pages/DraftPage.tsx';
import { LobbyPage } from './pages/LobbyPage.tsx';
import { ResultsPage } from './pages/ResultsPage.tsx';
import { ReturningPage } from './pages/ReturningPage.tsx';
import { SessionEndedPage } from './pages/SessionEndedPage.tsx';
import { StartPage } from './pages/StartPage.tsx';
import { useRoom } from './room/useRoom.ts';
import { Scene } from './scene/Scene.tsx';

export function App() {
  const { ended, isConnected } = useRoom();
  const room = useShownRoom();
  const { state } = room;
  // Without a connection the room is only a picture of how it was, so it loses its colour.
  const isLost = !isConnected && state !== null && !ended;
  return (
    <>
      <Scene state={state} />
      <ConnectionStatus />
      <OtherRoom />
      <main className={isLost ? 'grayscale' : ''}>
        <CurrentPage {...room} />
      </main>
    </>
  );
}

/** The server's status decides which page a player sees. */
function CurrentPage({ state, hasJustEnded }: ReturnType<typeof useShownRoom>) {
  const { ended, session } = useRoom();
  if (ended) return <SessionEndedPage reason={ended} />;
  if (!session) return <StartPage />;
  if (!state) return <ReturningPage />;
  if (state.status === 'lobby') return <LobbyPage state={state} myId={session.playerId} />;
  if (state.turn) return <DraftPage state={state} turn={state.turn} myId={session.playerId} />;
  if (!state.results) return null; // the server always sends them with a match that is over
  return <ResultsPage state={state} results={state.results} myId={session.playerId} hasJustEnded={hasJustEnded} />;
}
