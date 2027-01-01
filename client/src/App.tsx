import { useEffect } from 'react';
import { closePage, useAccount, useSidePage } from './account/useAccount.ts';
import { ConnectionStatus } from './components/ConnectionStatus.tsx';
import { OtherRoom } from './components/OtherRoom.tsx';
import { ReactionAnnouncer, ReactionButton } from './components/Reactions.tsx';
import { RecoveryCodeWindow } from './components/RecoveryCodeWindow.tsx';
import { SoundButton } from './components/SoundButton.tsx';
import { useShownRoom } from './components/useShownRoom.ts';
import { useWakeLock } from './components/useWakeLock.ts';
import { BidWarPage } from './pages/BidWarPage.tsx';
import { ClashPage } from './pages/ClashPage.tsx';
import { DailyPage } from './pages/DailyPage.tsx';
import { DraftPage } from './pages/DraftPage.tsx';
import { LobbyPage } from './pages/LobbyPage.tsx';
import { MegaDraftPage } from './pages/MegaDraftPage.tsx';
import { PrivacyPage } from './pages/PrivacyPage.tsx';
import { ProfilePage } from './pages/ProfilePage.tsx';
import { ResultsPage } from './pages/ResultsPage.tsx';
import { ReturningPage } from './pages/ReturningPage.tsx';
import { SessionEndedPage } from './pages/SessionEndedPage.tsx';
import { StartPage } from './pages/StartPage.tsx';
import { TowerPage } from './pages/TowerPage.tsx';
import { VotePage } from './pages/VotePage.tsx';
import { useRoom } from './room/useRoom.ts';
import { Scene } from './scene/Scene.tsx';
import { useSounds } from './sound/useSounds.ts';

export function App() {
  const { ended, isConnected, session, leftOut } = useRoom();
  const { recoveryCode } = useAccount();
  const room = useShownRoom();
  const { state } = room;
  useSounds(state, session?.playerId ?? null, isConnected);
  // Until the results: the vote and the Clash need no touch for a while either.
  useWakeLock(!ended && session !== null && state !== null && state.status !== 'lobby' && state.results === null);
  // The draft has its sound button in the status panel. See CurrentPage.
  const isDraft = !ended && session !== null && state?.status === 'in_progress';
  // Without a connection the room is only a picture of how it was, so it loses its colour.
  const isLost = !isConnected && state !== null && !ended;
  // Emoji during a match and on its results, never in the lobby. The draft has the button in its status panel.
  const canReact = !ended && session !== null && state !== null && state.status !== 'lobby';
  return (
    <>
      <Scene state={state ?? leftOut?.state ?? null} />
      <ConnectionStatus />
      <OtherRoom />
      <main className={isLost ? 'grayscale' : ''}>
        <CurrentPage {...room} />
      </main>
      {!isDraft && <SoundButton isFloating />}
      {canReact && !isDraft && <ReactionButton isFloating />}
      {canReact && <ReactionAnnouncer />}
      {recoveryCode && <RecoveryCodeWindow code={recoveryCode} />}
    </>
  );
}

/** The server's status decides which page a player sees. */
function CurrentPage({ state, hasJustEnded }: ReturnType<typeof useShownRoom>) {
  const { ended, session, leftOut, xpUpdate } = useRoom();
  // A rematch started without this player. They keep their results, with a note.
  if (ended === 'REMATCH_STARTED' && leftOut?.state.results) {
    const { state: last, myId } = leftOut;
    return <ResultsPage state={last} results={leftOut.state.results} myId={myId} xpUpdate={leftOut.xpUpdate} hasJustEnded={false} isLeftOut />;
  }
  if (ended) return <SessionEndedPage reason={ended} />;
  if (!session) return <StartOrSidePage />;
  if (!state) return <ReturningPage />;
  if (state.status === 'lobby') return <LobbyPage state={state} myId={session.playerId} />;
  if (state.status === 'in_progress' && state.openCards) return <MegaDraftPage state={state} myId={session.playerId} />;
  if (state.round) return <BidWarPage state={state} round={state.round} myId={session.playerId} />;
  if (state.turn) return <DraftPage state={state} turn={state.turn} myId={session.playerId} />;
  if (state.vote?.isOpen) return <VotePage state={state} vote={state.vote} myId={session.playerId} />;
  if (state.clash) return <ClashPage state={state} clash={state.clash} myId={session.playerId} />;
  if (!state.results) return null; // the server always sends them with a match that is over
  return <ResultsPage state={state} results={state.results} myId={session.playerId} xpUpdate={xpUpdate} hasJustEnded={hasJustEnded} />;
}

/** The profile is at /profile and the daily questions at /daily, and only while someone is signed in. The Tower and /privacy are for everyone. */
function StartOrSidePage() {
  const { isOn, isChecked, account } = useAccount();
  const page = useSidePage();
  // Signed out, here or on another device, or a guest who typed the address.
  const isForNobody = page !== null && page !== 'privacy' && page !== 'tower' && isOn && isChecked && account === null;
  useEffect(() => void (isForNobody && closePage('/')), [isForNobody]);
  if (page === 'privacy') return <PrivacyPage />;
  if (page === 'tower') return <TowerPage />;
  if (!page || !account) return <StartPage />;
  return page === 'profile' ? <ProfilePage account={account} /> : <DailyPage />;
}
