// How strong random sets of cards are, for each choice of anime. "Luck or skill?" compares a
// side's own cards with them, to say how lucky those were.
//
// Working out 2,000 sets takes about 0.15 seconds, and no other match may wait that long. So
// it happens a few sets at a time, and the server answers everyone in between. It starts
// with the match, so it is done long before the results.
//
// The strengths are PRIVATE. Never send, save or log one.

import { luckSettings } from '../config/game.ts';
import { dealerKeyOf, hasDealtCards, makeDealer } from '../domain/luckOrSkill.ts';
import type { Match, RandomInt } from '../domain/match.ts';

type Options = {
  randomInt: RandomInt;
  /** Hears of a mistake in here. It costs the matches their luck labels, and nothing else. */
  failed: (action: string, error: unknown) => void;
  // Tests replace these.
  sets?: number;
  setsPerStep?: number;
  maxChoices?: number;
  /** Runs something after the server has dealt with the messages that are waiting. */
  runSoon?: (run: () => void) => void;
};

type Run = (randomStrengths: number[]) => void;
type Choice = { strengths: number[]; waiting: Run[] };
type Job = { key: string; choice: Choice; deal: () => number };

export type LuckTable = ReturnType<typeof createLuckTable>;

export function createLuckTable({ randomInt, failed, runSoon = (run) => void setImmediate(run), ...sizes }: Options) {
  const { sets, setsPerStep, maxChoices } = { ...luckSettings, ...sizes };
  /** The one used longest ago comes first, and goes first when there are too many. */
  const choices = new Map<string, Choice>();
  /** What is still being worked out, one at a time. */
  const jobs: Job[] = [];
  let isStepPlanned = false;

  /** Call this when a match starts. */
  function prepare(match: Match): void {
    if (hasDealtCards(match)) findChoice(match);
  }

  /** Calls run with the strengths of random cards for this match: now if they are known, or else as soon as they are. */
  function whenKnown(match: Match, run: Run): void {
    const { strengths, waiting } = findChoice(match);
    if (strengths.length === sets) run(strengths);
    else waiting.push(run);
  }

  function findChoice(match: Match): Choice {
    const key = dealerKeyOf(match);
    const known = choices.get(key);
    const choice = known ?? { strengths: [], waiting: [] };
    choices.delete(key); // so that it goes back in at the end
    choices.set(key, choice);
    if (known) return choice;

    jobs.push({ key, choice, deal: makeDealer(match, randomInt) });
    planStep();
    const [oldest] = choices.keys();
    if (choices.size > maxChoices && oldest !== undefined) choices.delete(oldest);
    return choice;
  }

  function planStep(): void {
    if (isStepPlanned || jobs.length === 0) return;
    isStepPlanned = true;
    runSoon(runStep);
  }

  function runStep(): void {
    isStepPlanned = false;
    const [job] = jobs;
    if (!job) return; // stopped
    const { key, choice, deal } = job;
    try {
      for (let count = 0; count < setsPerStep && choice.strengths.length < sets; count += 1) choice.strengths.push(deal());
      if (choice.strengths.length === sets) {
        jobs.shift();
        for (const run of choice.waiting.splice(0)) run(choice.strengths);
      }
    } catch (error) {
      // An error here would otherwise stop the whole server, with every match on it.
      if (jobs[0] === job) jobs.shift();
      choices.delete(key);
      failed('Working out how strong random cards are', error);
    }
    planStep();
  }

  /** For when the server shuts down. */
  function stop(): void {
    jobs.length = 0;
  }

  return { prepare, whenKnown, stop };
}
