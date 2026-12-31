import type { ClosedQuestion, Daily, OpenQuestion } from '@anime-draft/shared';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { closePage } from '../account/useAccount.ts';
import { ActionButton } from '../components/ActionButton.tsx';
import { CharacterPicture } from '../components/CharacterPicture.tsx';
import { LevelBar } from '../components/LevelBar.tsx';
import { LinkButton } from '../components/LinkButton.tsx';
import { PageHeading } from '../components/PageHeading.tsx';
import { Problem } from '../components/Problem.tsx';
import { useAction } from '../components/useAction.ts';
import { titleNews } from '../components/xp.ts';
import { describeResult, describeWait, useDaily, useOpenDaily, xpOfNewest } from '../daily/useDaily.ts';
import { useRoom, useSecondsFrom } from '../room/useRoom.ts';
import { lastSeconds } from '../scene/moon.ts';
import { useDailySounds } from '../sound/useSounds.ts';

const backToStart = () => closePage('/');

/**
 * The daily questions, only for a signed-in player. The panel stands where the lobby's does,
 * and the moon beside it is the timer. The server decides which question is open.
 */
export function DailyPage() {
  useOpenDaily();
  const { daily, problem, reload } = useDaily();
  return (
    <div className="absolute inset-x-0 top-0 min-h-svh">
      <div className="relative flex min-h-svh flex-col px-4 pt-[19svh] pb-4 tablet:px-8 tablet:pt-[29svh] short:px-[68px] short:pt-4 short:has-[[data-question]]:py-2 desktop:justify-center desktop:py-2 desktop:pl-[min(4.2vw,64px)]">
        <div data-daily className="group punched relative w-full rounded-[3px] bg-card px-5 pt-7 pb-4 max-desktop:mx-auto max-desktop:max-w-[700px] tablet:px-9 tablet:pt-8 tablet:pb-6 short:has-[[data-question]]:flex short:has-[[data-question]]:min-h-[calc(100svh-16px)] short:has-[[data-question]]:flex-col short:has-[[data-question]]:pt-6 short:has-[[data-question]]:pb-3 desktop:w-[min(60vw,640px)]">
          {/* On a phone held sideways, a question needs the height: only "1 of 5" stays, at the end of its line. */}
          <div className="flex items-baseline justify-between gap-x-4 short:group-has-[[data-question]]:absolute short:group-has-[[data-question]]:top-6 short:group-has-[[data-question]]:right-9">
            <PageHeading className="m-0 text-[20px] tablet:text-[26px] short:group-has-[[data-question]]:sr-only">Daily questions</PageHeading>
            {daily && daily.closed.length + (daily.open ? 1 : 0) > 0 && (
              <span data-progress className="whitespace-nowrap text-text-2">
                {daily.closed.length + (daily.open ? 1 : 0)} of {daily.count}
              </span>
            )}
          </div>
          {daily ? <Today daily={daily} /> : <Loading problem={problem} onRetry={() => void reload()} />}
        </div>
      </div>
    </div>
  );
}

const Loading = ({ problem, onRetry }: { problem: string | null; onRetry: () => void }) => (
  <>
    <div className="mt-3 min-h-12">{problem ? <Problem text={problem} /> : <p role="status">Loading today’s questions…</p>}</div>
    <div className="mt-3 grid grid-cols-2 gap-3">
      <ActionButton type="button" disabled={!problem} onClick={onRetry}>
        Try again
      </ActionButton>
      <ActionButton type="button" outlined onClick={backToStart}>
        Back to start
      </ActionButton>
    </div>
  </>
);

/** The start, a question, what came of it, or all of them at the end. */
function Today({ daily }: { daily: Daily }) {
  const { config } = useRoom();
  const { next } = useDaily();
  const { problem, run } = useAction<string>();
  useDailySounds(daily);
  // After the last question, its result shows first. After a reload, everything is at the end at once.
  const [isAtLast, setIsAtLast] = useState(false);
  const isLastOpen = daily.open?.number === daily.count;
  useEffect(() => void (isLastOpen && setIsAtLast(true)), [isLastOpen]);

  const goOn = () => void run(next);
  const newest = daily.closed.at(-1);
  if (daily.open) return <Asked key={daily.open.number} question={daily.open} />;
  if (!newest) return <Intro onStart={goOn} problem={problem} />;
  const isDone = daily.closed.length === daily.count;
  if (isDone && !isAtLast) return <Summary daily={daily} />;
  return (
    <Answered key={newest.number} question={newest} xp={config?.accounts ? xpOfNewest(daily, config.accounts.daily) : 0} problem={problem}>
      <ActionButton type="button" onClick={isDone ? () => setIsAtLast(false) : goOn}>
        {isDone ? 'See the result' : 'Next question'}
      </ActionButton>
    </Answered>
  );
}

function Intro({ onStart, problem }: { onStart: () => void; problem: string | null }) {
  const { config } = useRoom();
  const rules = config?.accounts?.daily;
  return (
    <>
      {rules && (
        <div className="mt-4 grid gap-2">
          <p>
            {rules.questions} questions, such as “Who has more Speed?”. Tap one of the two characters. You have {rules.seconds} seconds for each, and one try.
          </p>
          <p>
            Each right answer gives {rules.xpPerRight} XP, and all {rules.questions} give {rules.xpForAll} more.
          </p>
          <p className="text-[14px] text-text-2">The time runs on if you close the page. You only see right or wrong: ratings stay hidden.</p>
        </div>
      )}
      <div className="text-highlight not-empty:mt-3">
        <Problem text={problem} />
      </div>
      <div className="mt-5 grid grid-cols-2 gap-3">
        <ActionButton type="button" onClick={onStart}>
          Start
        </ActionButton>
        <ActionButton type="button" outlined onClick={backToStart}>
          Back to start
        </ActionButton>
      </div>
    </>
  );
}

type Shown = Pick<OpenQuestion, 'attributeKey' | 'text' | 'characters'>;

/** The question over its two cards. The focus comes here with every new one, or the button that was pressed would leave it nowhere. */
function Question({ question, children }: { question: Shown; children: (character: Shown['characters'][number]) => ReactNode }) {
  const { config } = useRoom();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  const kanji = config?.attributes.find(({ key }) => key === question.attributeKey)?.kanji;
  return (
    <>
      <h2 ref={heading} tabIndex={-1} data-question className="mt-3 mb-3 flex min-h-[2lh] items-center gap-3 text-[19px] tablet:min-h-0 tablet:text-[26px] short:mt-0 short:mb-2 short:pr-13 short:text-[18px]">
        <span aria-hidden className="text-[30px] leading-none text-highlight tablet:text-[36px] short:text-[24px]">
          {kanji}
        </span>
        {question.text}
      </h2>
      <div className={`grid grid-cols-2 grid-rows-[minmax(0,1fr)_auto] gap-x-3 tablet:gap-x-4 ${cardsHeight}`}>{question.characters.map(children)}</div>
    </>
  );
}

/**
 * What the window has left for the two cards after everything else on the page, up to the height
 * where a picture is large enough. So a longer name takes its room from the pictures. On a phone
 * held sideways, the panel is as tall as the window, and the cards take what is left in it.
 */
const cardsHeight =
  'h-[max(190px,min(42vw+70px,81svh-298px))] tablet:h-[max(190px,min(356px,71svh-282px))] short:h-auto short:min-h-[150px] short:flex-1 desktop:h-[max(190px,min(356px,100svh-282px))]';

/** Two rows that both cards share, so their pictures are as tall as each other. */
const cardLook = 'm-0 row-span-2 grid w-full grid-rows-subgrid rounded-[3px] border bg-bg-2 p-0 text-left text-text';

/** The picture, the name and the anime, which are never cut off. */
const Card = ({ character, badge }: { character: Shown['characters'][number]; badge?: string }) => (
  <>
    <span className="relative block min-h-0 w-full">
      <CharacterPicture character={character} shape="face" />
      {badge && <strong className={`absolute top-0 left-0 px-2.5 py-1 leading-tight ${badge === 'Right' ? 'bg-purple text-bg' : 'bg-card text-text'}`}>{badge}</strong>}
    </span>
    <span className="block w-full px-2.5 py-2 leading-tight">
      <strong className="block text-[15px] leading-tight tablet:text-[17px] short:text-[15px]">{character.name}</strong>
      <span className="block text-[13px] text-text-2 tablet:text-[14px] short:text-[13px]">{character.anime}</span>
    </span>
  </>
);

/**
 * Below the cards, as tall as an answer needs with "This feels wrong", so nothing moves when it
 * comes. On a phone held sideways there is one row for everything.
 */
const footer = 'mt-3 grid min-h-[120px] grid-cols-2 content-start gap-x-3 gap-y-2 tablet:min-h-[100px] short:mt-2 short:min-h-12';

function Asked({ question }: { question: OpenQuestion }) {
  const { answer, receivedAt } = useDaily();
  const { problem, run } = useAction<string>();
  const [chosenId, setChosenId] = useState<string | null>(null);
  const seconds = useSecondsFrom(question.remainingMs, receivedAt);

  async function choose(characterId: string) {
    if (chosenId) return;
    setChosenId(characterId);
    if (!(await run(() => answer(question.number, characterId)))) setChosenId(null); // the player can try again
  }

  return (
    <>
      <Question question={question}>
        {(character) => (
          <button
            key={character.characterId}
            type="button"
            data-choice
            data-own-sound
            onClick={() => void choose(character.characterId)}
            className={`${cardLook} cursor-pointer hover:border-highlight ${chosenId === character.characterId ? 'border-highlight outline-2 outline-highlight' : 'border-purple'}`}
          >
            <Card character={character} />
          </button>
        )}
      </Question>
      <div className={`${footer} short:grid-cols-[auto_minmax(0,1fr)]`}>
        <p role="timer" className={`col-span-2 flex h-12 items-center short:not-last:col-span-1 gap-3 rounded-[3px] px-3 ${seconds <= lastSeconds ? 'bg-crimson' : 'bg-bg-2'}`}>
          <span className="min-w-[2ch] font-display text-[28px] leading-none">{seconds}</span>
          {seconds === 0 ? 'Time’s up.' : `second${seconds === 1 ? '' : 's'} left`}
        </p>
        {problem && (
          <div className="col-span-2 text-[15px] leading-tight text-highlight short:col-span-1 short:self-center short:text-[14px]">
            <Problem text={problem} />
          </div>
        )}
      </div>
    </>
  );
}

type AnsweredProps = { question: ClosedQuestion; xp: number; problem: string | null; /** The button that goes on. */ children: ReactNode };

/** Only right or wrong, never by how much. Without an answer, it doesn't say who was right. */
function Answered({ question, xp, problem, children }: AnsweredProps) {
  const { flag } = useDaily();
  const { problem: flagProblem, run } = useAction<string>();
  const { number, chosenId, isRight, feelsWrong } = question;
  const wrong = problem ?? flagProblem;
  return (
    <>
      <Question question={question}>
        {(character) => {
          const isChosen = character.characterId === chosenId;
          return (
            <div key={character.characterId} data-chosen={isChosen || undefined} className={`${cardLook} ${isChosen ? 'border-highlight outline-2 outline-highlight' : 'border-line'}`}>
              <Card character={character} badge={isChosen ? (isRight ? 'Right' : 'Wrong') : undefined} />
            </div>
          );
        }}
      </Question>
      <div className={`${footer} items-center short:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]`}>
        <p role="status" className="leading-tight font-bold">
          {describeResult(question, xp)}
        </p>
        <div className="grid min-h-12 short:order-last">{children}</div>
        <div className="col-span-2 flex flex-wrap items-center gap-x-4 text-[14px] leading-tight short:col-span-1 short:max-w-[150px]">
          {chosenId !== null && (
            <LinkButton type="button" aria-pressed={feelsWrong} onClick={() => void run(() => flag(number, !feelsWrong))}>
              {feelsWrong ? 'Take it back' : 'This feels wrong'}
            </LinkButton>
          )}
          {wrong !== null ? (
            <div className="text-highlight">
              <Problem text={wrong} />
            </div>
          ) : (
            chosenId !== null && <span className="text-text-2 short:sr-only">{feelsWrong ? 'Thanks. This helps us fix unfair ratings.' : 'It should be the other way round.'}</span>
          )}
        </div>
      </div>
    </>
  );
}

function Summary({ daily: { closed, count, xp, level, newTitles, endsInMs } }: { daily: Daily }) {
  const { config } = useRoom();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  const news = titleNews(config, newTitles);
  return (
    <>
      <h2 ref={heading} tabIndex={-1} className="mt-3 text-[26px] tablet:text-[34px]">
        {closed.filter(({ isRight }) => isRight).length} of {count} right
      </h2>
      <div className="mt-3 flex items-center gap-x-3">
        <span className="font-display text-[18px] leading-none whitespace-nowrap text-highlight">+{xp} XP</span>
        <div className="min-w-0 flex-1">
          <LevelBar level={level} gained={xp} />
        </div>
        <span className="whitespace-nowrap">Level {level.level}</span>
      </div>
      {news && <p className="mt-1.5 font-bold text-highlight">{news}</p>}
      <ol className="mt-3 border-b border-line leading-tight">
        {closed.map(({ number, text, characters, chosenId, isRight }) => {
          const chosen = characters.find(({ characterId }) => characterId === chosenId);
          return (
            <li key={number} className="flex items-center justify-between gap-x-4 border-t border-line py-1.5">
              <span className="min-w-0">
                <span className="block text-[14px] text-text-2">{text}</span>
                <strong>{chosen?.name ?? 'No answer in time'}</strong>
              </span>
              <span className={isRight ? 'font-bold text-highlight' : 'text-text-2'}>{isRight ? 'Right' : 'Wrong'}</span>
            </li>
          );
        })}
      </ol>
      <p className="mt-3 text-[14px] text-text-2">New questions come at midnight India time, in {describeWait(endsInMs)}.</p>
      <div className="mt-3 grid tablet:grid-cols-2">
        <ActionButton type="button" onClick={backToStart}>
          Back to start
        </ActionButton>
      </div>
    </>
  );
}
