import type { Tower, TowerFight, TowerRun } from '@anime-draft/shared';
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { closePage, useAccount } from '../account/useAccount.ts';
import { ActionButton } from '../components/ActionButton.tsx';
import { ArrivingCard } from '../components/ArrivingCard.tsx';
import { loadCardPictures, useWaitForPictures } from '../components/cardPictures.ts';
import type { Character } from '../components/CharacterCard.tsx';
import { CharacterPicture } from '../components/CharacterPicture.tsx';
import { FightStage } from '../components/FightStage.tsx';
import { Flight, landingMark } from '../components/Flight.tsx';
import { GiveUpButton } from '../components/GiveUpButton.tsx';
import { LevelBar } from '../components/LevelBar.tsx';
import { LinkButton } from '../components/LinkButton.tsx';
import { PageHeading } from '../components/PageHeading.tsx';
import { Problem } from '../components/Problem.tsx';
import { TowerBuild } from '../components/TowerBuild.tsx';
import { NextBoss, TowerOpponents } from '../components/TowerOpponents.tsx';
import { TowerRounds } from '../components/TowerRounds.tsx';
import { useAction } from '../components/useAction.ts';
import { titleNews } from '../components/xp.ts';
import { useRoom } from '../room/useRoom.ts';
import { useIsStill } from '../scene/useMedia.ts';
import { useFightSounds, useTowerSounds } from '../sound/useSounds.ts';
import { describeCleared, describeFighters, describePrize, nameFighters, useFightClock, useOpenTower, useTower } from '../tower/useTower.ts';

const toStart = () => closePage('/');

/**
 * The Tower, for one player: a draft, and then floor after floor. The server decides everything. What
 * shows depends on the climb it sends, and a fight it has decided is played here round by round.
 */
export function TowerPage() {
  useOpenTower();
  const view = useTower();
  useTowerSounds(view);
  const { tower, isFighting, hasMovedOn } = view;
  const run = tower?.run;
  if (!tower || !run) return <Entrance tower={tower} />;
  if (isFighting && run.lastFight) return <Fight key={run.step} tower={tower} run={run} fight={run.lastFight} />;
  return (
    // The cards fly over whatever comes next, so this box stays while the parts in it change.
    <div className="absolute inset-x-0 top-0">
      {run.phase === 'draft' && <Draft run={run} />}
      {run.phase === 'choose' && hasMovedOn && <Choose key={run.floor} run={run} />}
      {(run.phase === 'over' || (run.phase === 'choose' && !hasMovedOn)) && <Outcome key={run.step} tower={tower} run={run} />}
      <TowerFlights run={run} />
    </div>
  );
}

// --- Before a climb -------------------------------------------------------------------------

/** The rules in short, and the button that starts a climb. Opening the page starts nothing. */
function Entrance({ tower }: { tower: Tower | null }) {
  const { problem: loadProblem, isWaking, record, reload, start } = useTower();
  const { problem, run } = useAction<string>();
  return (
    <div className="absolute inset-x-0 top-0 min-h-svh">
      <div className="relative flex min-h-svh flex-col px-4 pt-[19svh] pb-4 tablet:px-8 tablet:pt-[29svh] short:px-[68px] short:pt-3 short:pb-3 desktop:justify-center desktop:py-2 desktop:pl-[min(4.2vw,64px)]">
        <div data-tower className="punched w-full rounded-[3px] bg-card px-5 pt-7 pb-5 max-desktop:mx-auto max-desktop:max-w-[700px] tablet:px-9 tablet:pt-9 tablet:pb-7 short:pt-6 short:pb-3 desktop:w-[min(60vw,640px)]">
          <PageHeading className="m-0 text-[26px] tablet:text-[34px] short:text-[22px]">The Tower</PageHeading>
          {tower ? (
            <>
              <ol className="mt-3 grid gap-2 leading-snug tablet:mt-4 tablet:gap-3 short:mt-2 short:gap-0.5 short:text-[14px]">
                <li>Build a fighter from random cards, one attribute from each.</li>
                <li>Then climb as high as you can. On each floor you fight attribute against attribute, and a boss waits on floors {bossFloors(tower)}.</li>
                <li>Choose a prize before each fight. Win, and their character takes that place in your build, if it’s better.</li>
                <li>Lose once, and the climb is over.</li>
              </ol>
              <p data-record className="mt-3 text-text-2 empty:hidden short:mt-1.5 short:text-[14px]">
                {record.runs > 0 && `Your best: ${describeCleared(record.bestFloor).toLowerCase()}. ${record.runs === 1 ? 'You’ve climbed once.' : `You’ve climbed ${record.runs} times.`}`}
              </p>
              <Waking isWaking={isWaking} problem={problem} />
            </>
          ) : (
            <div className="mt-3 min-h-12">
              {loadProblem ? <Problem text={loadProblem} /> : <p role="status">{isWaking ? 'The server was asleep and is waking up. This takes about a minute.' : 'Looking for your climb…'}</p>}
            </div>
          )}
          <div className="mt-4 grid grid-cols-2 gap-3 tablet:mt-5 short:mt-2">
            {tower ? (
              <ActionButton type="button" onClick={() => void run(start)}>
                Start
              </ActionButton>
            ) : (
              <ActionButton type="button" disabled={!loadProblem} onClick={() => void reload()}>
                Try again
              </ActionButton>
            )}
            <ActionButton type="button" outlined onClick={toStart}>
              Back to start
            </ActionButton>
          </div>
        </div>
      </div>
    </div>
  );
}

/** "4, 7 and 10". */
function bossFloors({ floors }: Tower): string {
  const numbers = floors.flatMap(({ isBoss }, index) => (isBoss ? [index + 1] : []));
  return numbers.length < 2 ? numbers.join('') : `${numbers.slice(0, -1).join(', ')} and ${numbers.at(-1)}`;
}

/** What is wrong, or that the page is still asking. A move that is on its way is never lost. */
function Waking({ isWaking, problem }: { isWaking: boolean; problem: string | null }) {
  return (
    <div className="text-[14px] leading-tight text-highlight not-empty:mt-2 tablet:text-[15px]">
      {isWaking ? <p role="status">The server is waking up. This can take a minute, and nothing is lost.</p> : <Problem text={problem} />}
    </div>
  );
}

// --- The climb ------------------------------------------------------------------------------

type FrameProps = { head: ReactNode; main: ReactNode; build: ReactNode; foot: ReactNode };

/**
 * One column on a phone and a tablet, without scrolling: the title, the large part, the build
 * and the buttons. On a laptop the build stands beside them. A phone held sideways has the
 * large part beside the title and the buttons, and the build in one row at the bottom.
 */
function Frame({ head, main, build, foot }: FrameProps) {
  return (
    <div
      className="grid h-svh min-h-[620px] grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)_26svh_auto] gap-2 p-2 [grid-template-areas:'head'_'main'_'build'_'foot'] tablet:min-h-[600px] tablet:gap-4 tablet:p-6 short:min-h-[309px] short:grid-rows-[auto_minmax(0,1fr)_84px] short:gap-1.5 short:p-2 desktop:min-h-[560px] desktop:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] desktop:grid-rows-[auto_minmax(0,1fr)_auto] desktop:gap-x-10 desktop:gap-y-4 desktop:px-10 desktop:py-[26px] desktop:[grid-template-areas:'head_build'_'main_build'_'main_foot'] short:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] short:[grid-template-areas:'head_main'_'foot_main'_'build_build']"
    >
      <div data-region="head" className="punched min-w-0 self-start bg-card px-4 pt-6 pb-2.5 [grid-area:head] tablet:px-6 tablet:pt-8 tablet:pb-4 short:px-3 short:pt-5 short:pb-2 desktop:px-8 desktop:pt-10 desktop:pb-5">
        {head}
      </div>
      {/* The sound button has the corner beside it. */}
      <div data-region="main" data-take-off className="min-h-0 min-w-0 [grid-area:main] short:mr-[52px]">
        {main}
      </div>
      <div data-region="build" className="min-h-0 min-w-0 [grid-area:build] desktop:max-h-[560px] desktop:self-center desktop:size-full desktop:pt-3">
        {build}
      </div>
      <div data-region="foot" className="min-w-0 [grid-area:foot] short:self-end">
        {foot}
      </div>
    </div>
  );
}

const title = 'm-0 pr-12 text-[24px] leading-[1.1] tablet:text-[32px] short:pr-0 short:text-[20px] desktop:pr-0 desktop:text-[40px]';
const line = 'm-0 mt-1 text-[14px] leading-snug text-text-2 tablet:text-[16px] short:text-[13px]';

function Draft({ run }: { run: TowerRun }) {
  const { place, isWaking } = useTower();
  const { problem, run: act } = useAction<string>();
  return (
    <Frame
      head={
        <>
          <PageHeading className={title}>
            Card {run.build.length + 1} of {run.attributes.length}
          </PageHeading>
          {run.nextBoss && <NextBoss boss={run.nextBoss} />}
        </>
      }
      main={run.card && <ArrivingCard key={run.card.characterId} character={run.card} />}
      build={<TowerBuild run={run} title="Tap a free attribute for this card" card={run.card} onPlace={(attributeKey) => void act(() => place(attributeKey))} />}
      foot={
        <div className="flex min-h-11 items-center justify-between gap-x-4">
          <div className="min-w-0 flex-1 *:mt-0!">
            <Waking isWaking={isWaking} problem={problem} />
          </div>
          <GiveUpButton />
        </div>
      }
    />
  );
}

function Choose({ run }: { run: TowerRun }) {
  const { fight, isWaking } = useTower();
  const { problem, run: act } = useAction<string>();
  const { opponents, floor, attributes, nextBoss, hasPrize } = run;
  const isBoss = opponents.length === 1;
  const [chosen, setChosen] = useState<number | null>(isBoss ? 0 : null);
  const [prizeKey, setPrizeKey] = useState<string | null>(null);
  const opponent = chosen === null ? null : opponents[chosen];
  const prize = attributes.find(({ key }) => key === prizeKey)?.name;
  // A round is short, so its pictures must be there before the fight. A boss is chosen from the start.
  useEffect(() => loadCardPictures([...(opponent ?? []), ...run.build.map(({ character }) => character)]), [chosen]);
  const isReady = opponent && (!hasPrize || prize);
  const win = hasPrize ? `Win, and you get their ${prize} if it’s better than yours.` : 'Win, and you clear this floor.';
  const hint = isReady ? win : opponent ? 'Tap the attribute that you want as your prize.' : prize ? 'Choose an opponent.' : 'Choose an opponent, and tap the prize you want.';

  return (
    <Frame
      head={
        <>
          <PageHeading className={title}>Floor {floor}</PageHeading>
          {isBoss ? <p className={line}>A boss. There’s no {hasPrize ? 'other opponent' : 'prize'} on this floor.</p> : nextBoss && <NextBoss boss={nextBoss} />}
        </>
      }
      main={<TowerOpponents opponents={opponents} chosen={chosen} onChoose={setChosen} />}
      build={<TowerBuild run={run} title={hasPrize ? 'Your build: tap the prize you want' : 'Your build'} onPrize={hasPrize ? setPrizeKey : undefined} prizeKey={prizeKey} />}
      foot={
        <>
          <p data-hint className="m-0 line-clamp-2 min-h-[2.5em] text-[13px] leading-[1.25] text-text-2 tablet:text-[15px] short:text-[13px]">
            {isWaking ? <span role="status">The server is waking up. This can take a minute, and nothing is lost.</span> : problem ? <strong role="alert" className="text-highlight">{problem}</strong> : hint}
          </p>
          <div className="mt-1 grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4">
            <GiveUpButton />
            <ActionButton type="button" disabled={!isReady} onClick={() => void (chosen !== null && act(() => fight(chosen, hasPrize ? prizeKey : null)))}>
              {prize ? `Fight for ${prize}` : 'Fight'}
            </ActionButton>
          </div>
        </>
      }
    />
  );
}

/** The Clash's own stage, with both characters for 0.8 seconds and the result for 0.8 more. */
function Fight({ tower, run, fight }: { tower: Tower; run: TowerRun; fight: TowerFight }) {
  const { endFight } = useTower();
  const { index, isLook } = useFightClock(fight, tower.lookMs, tower.resultMs, useWaitForPictures(fight.rounds), endFight);
  const round = fight.rounds[index]!;
  useFightSounds(round, isLook);
  const done = fight.rounds.slice(0, isLook ? index : index + 1);
  const pointsOf = (side: 'you' | 'tower') => done.filter(({ wonBy }) => wonBy === side).length;
  const outcomeOf = (side: 'you' | 'tower') => (isLook ? null : round.wonBy === null ? 'even' : round.wonBy === side ? 'won' : 'lost');
  const isFusion = fight.opponent.length > 1;
  return (
    <div data-fight-round={index + 1}>
      <FightStage
        title={`Floor ${fight.floor}`}
        round={index + 1}
        roundCount={fight.rounds.length}
        shown={done.map(({ wonBy }) => wonBy !== null)}
        attribute={run.attributes.find(({ key }) => key === round.attributeKey)}
        tag={round.attributeKey === fight.prizeKey && <span className="ml-2 font-body text-[14px] font-bold whitespace-nowrap text-highlight tablet:text-[18px]">★ Your prize</span>}
        sides={[
          { key: 'you', name: 'You', members: null, points: pointsOf('you'), character: round.own, outcome: outcomeOf('you'), beside: isFusion && <span className="hidden h-7 short:block" />, under: isFusion && <FacesBelow fight={fight} fighterId={null} /> },
          {
            ...{ key: 'tower', name: 'Tower', members: null, points: pointsOf('tower'), character: round.other, outcome: outcomeOf('tower') },
            // Under the card, or beside the name on a phone held sideways, where the card needs the height.
            beside: isFusion && <FacesBeside fight={fight} fighterId={round.other.characterId} />,
            under: isFusion && <FacesBelow fight={fight} fighterId={round.other.characterId} />,
          },
        ]}
        phase={isLook ? 'look' : 'result'}
        labelKey={isLook ? null : round.label}
        isQuick
      >
        <div className="flex items-center gap-x-4">
          <ActionButton type="button" outlined onClick={endFight}>
            Skip
          </ActionButton>
          <p className="m-0 line-clamp-2 min-w-0 flex-1 text-[13px] leading-snug text-text-2 tablet:text-[15px]">
            Against <span aria-hidden>{describeFighters(fight.opponent)}</span>
            <span className="sr-only">{nameFighters(fight.opponent)}</span>
          </p>
        </div>
      </FightStage>
    </div>
  );
}

type FacesProps = { fight: TowerFight; fighterId: string | null };

/** Everyone in a fusion, with a bright border around the one who fights this round. */
const faces = ({ fight, fighterId }: FacesProps, size: string) =>
  fight.opponent.map((character) => (
    <span key={character.characterId} data-fighter={character.characterId === fighterId ? 'now' : 'waits'} className={`aspect-square min-w-0 border-2 ${size} ${character.characterId === fighterId ? 'border-highlight' : 'border-line opacity-60'}`}>
      <CharacterPicture character={character} shape="face" />
    </span>
  ));

/** On a phone held sideways: one row that takes what the name leaves over. */
const FacesBeside = (props: FacesProps) => (
  <span aria-hidden className="hidden h-7 min-w-0 flex-1 items-center gap-0.5 short:flex">
    {faces(props, 'max-w-7 flex-1')}
  </span>
);

/** Everywhere else: under the card, more than four in two rows. The player's side has the same without a fighter, unseen, so both cards are as large. */
function FacesBelow(props: FacesProps) {
  const count = props.fight.opponent.length;
  const columns = count > 4 ? Math.ceil(count / 2) : count;
  return (
    <div aria-hidden className={`mt-1 grid justify-center gap-1 short:hidden ${props.fighterId === null ? 'invisible' : ''}`} style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 36px))` }}>
      {faces(props, '')}
    </div>
  );
}

// --- After a fight --------------------------------------------------------------------------

/** "You won 6 rounds to 3." */
function describeFight({ isWon, points, decidedBy }: TowerFight): string {
  const { you, tower } = points;
  if (decidedBy === 'points') return isWon ? `You won ${you} to ${tower}.` : `You lost ${you} to ${tower}.`;
  if (decidedBy === 'equal') return `${you} to ${tower}, and equal totals too. Then you win.`;
  return `${you} to ${tower}, so the higher total decided: ${isWon ? 'yours' : 'the Tower’s'}.`;
}

/** A cleared floor, or the end of the climb. */
function Outcome({ tower, run }: { tower: Tower; run: TowerRun }) {
  const { config } = useRoom();
  const { isOn } = useAccount();
  const { start, goOn, record, isWaking } = useTower();
  const { problem, run: act } = useAction<string>();
  const { lastFight, end, floor, floorsCleared, attributes, newTitles, secretTitle } = run;
  const isOver = run.phase === 'over';
  const news = titleNews(config, newTitles, secretTitle);
  const heading = end === 'beaten' ? 'You beat the Tower' : isOver ? `You reached floor ${floor}` : `Floor ${floorsCleared} cleared`;
  const prizeRound = lastFight?.rounds.find(({ attributeKey }) => attributeKey === lastFight.prizeKey);
  const hasPrize = !isOver && lastFight?.prize != null && prizeRound !== undefined;
  const isTaken = lastFight?.prize === 'taken';
  const goesOn = !isOver && floorsCleared === tower.floors.length; // the last of the normal floors

  return (
    <Frame
      head={
        <>
          <PageHeading className={title}>{heading}</PageHeading>
          <p className={line}>
            {end === 'given-up' ? 'You gave up this climb.' : lastFight && describeFight(lastFight)}
            {isOver && ` ${describeCleared(floorsCleared)}. Your best: ${record.bestFloor}.`}
            {goesOn && ' The Tower goes on.'}
          </p>
          {hasPrize && (
            <div data-prize className="m-0 mt-2 flex items-center gap-2.5 text-[14px] leading-tight font-bold tablet:text-[17px] short:mt-1 short:text-[13px]">
              <span data-prize-face className="size-12 shrink-0 border-2 border-highlight tablet:size-16 short:size-10">
                <CharacterPicture character={isTaken ? prizeRound.other : prizeRound.own} shape="face" />
              </span>
              <span className="line-clamp-3">{describePrize(lastFight, attributes)}</span>
            </div>
          )}
          {tower.account && (
            <div data-xp className="mt-2 flex items-center gap-x-3 text-[14px] short:mt-1">
              <span className="font-display leading-none whitespace-nowrap text-highlight">+{run.xp} XP</span>
              <div className="min-w-0 flex-1">
                <LevelBar level={tower.account.level} gained={run.xp} />
              </div>
              <span className="whitespace-nowrap">Level {tower.account.level.level}</span>
            </div>
          )}
          {tower.account && run.xp === 0 && floorsCleared > 0 && <p className={line}>Your best climb today already gave the XP for these floors.</p>}
          {!tower.account && isOver && isOn && floorsCleared > 0 && <p className={line}>Signed in, you’d get XP for every cleared floor.</p>}
          {news && <p className="m-0 mt-1 text-[14px] leading-snug font-bold text-highlight short:mt-0 short:line-clamp-1 short:text-[13px]">{news}</p>}
        </>
      }
      main={
        lastFight && (
          <section aria-labelledby="last-fight" className="flex max-h-full flex-col bg-card px-3 py-1.5 tablet:px-6 tablet:py-4 short:px-3 short:py-1">
            <h2 id="last-fight" className="m-0 font-body text-[14px] leading-tight font-bold max-tablet:sr-only short:sr-only desktop:mb-1 desktop:text-[17px]">
              {isOver ? `Your last fight, on floor ${lastFight.floor}` : 'The fight'}
            </h2>
            {/* Its hidden texts for screen readers stay inside it, or they would make the page scroll. */}
            <div className="relative min-h-0 overflow-y-auto">
              <TowerRounds fight={lastFight} attributes={attributes} />
            </div>
          </section>
        )
      }
      build={<TowerBuild run={run} title={isOver ? 'Your final build' : 'Your build'} />}
      foot={
        isOver ? (
          <>
            <div className="mb-1 empty:hidden *:mt-0!">
              <Waking isWaking={isWaking} problem={problem} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <ActionButton type="button" onClick={() => void act(start)}>
                Climb again
              </ActionButton>
              <ActionButton type="button" outlined onClick={toStart}>
                To start
              </ActionButton>
            </div>
          </>
        ) : (
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4">
            <ActionButton type="button" onClick={goOn}>
              To floor {floor}
            </ActionButton>
            <LinkButton type="button" onClick={toStart}>
              Take a break
            </LinkButton>
          </div>
        )
      }
    />
  );
}

// --- Cards in the air -----------------------------------------------------------------------

type Flying = { id: string; character: Character; attributeKey: string; from: string | null };

/**
 * A placed card flies from the middle into its slot, and a prize from its place beside the
 * title. Only a picture: the slot is filled underneath, and clicks go through it. Nothing flies
 * after a reload.
 */
function TowerFlights({ run }: { run: TowerRun }) {
  const isStill = useIsStill();
  const { justFought } = useTower();
  const seen = useRef<TowerRun | null>(null);
  const [flying, setFlying] = useState<Flying | null>(null);
  useLayoutEffect(() => {
    const before = seen.current;
    seen.current = run;
    if (isStill || before?.runId !== run.runId || run.step !== before.step + 1) return;
    const placed = run.build.find(({ attributeKey }) => before.build.every((slot) => slot.attributeKey !== attributeKey));
    if (placed) setFlying({ id: `${run.step}`, ...placed, from: null });
  }, [run, isStill]);
  // A fight has its own page, so this one is new after it. The store knows that it just ended.
  useLayoutEffect(() => {
    const prize = run.lastFight?.prize === 'taken' ? run.build.find(({ attributeKey }) => attributeKey === run.lastFight?.prizeKey) : undefined;
    if (justFought && !isStill && prize) setFlying({ id: `prize ${run.step}`, ...prize, from: '[data-prize-face]' });
  }, []);
  if (!flying) return null;
  const { id, character, attributeKey, from } = flying;
  return <Flight key={id} pick={{ character }} landing={landingMark('tower', attributeKey)} isFromOpenCards={from !== null} from={from ?? undefined} onEnd={() => setFlying(null)} />;
}
