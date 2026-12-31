// Every screen of the daily questions, for the pictures and the layout checks.

import type { ClosedQuestion, Daily, DailyCharacter, OpenQuestion } from '@anime-draft/shared';
import { attributes, dailyCount } from '../../server/src/config/game.ts';
import { askFor } from '../../server/src/daily/questions.ts';
import { pictures, signedIn, type AccountsOnScreen } from './accountScreens.ts';
import { button, heading } from './browser.ts';
import type { Screen } from './madeUpRooms.ts';

/** Nobody from the game: with a real name, "Right" would say something about a real rating. */
const names = ['Captain Comet', 'Ren Kurogane', 'Mira Vale', 'Old Man Tatsu', 'Yuna Hoshi', 'Baron Ash', 'Kiko', 'Doctor Marrow', 'Shin Arashi', 'Lady Ember'];
const anime = ['One Piece', 'Hunter x Hunter', 'Solo Leveling', 'Fullmetal Alchemist', 'Bleach', 'Attack on Titan', 'One Piece', 'Dragon Ball', 'Naruto', 'Demon Slayer'];
const character = (index: number): DailyCharacter => ({ characterId: `daily-${index}`, name: names[index]!, anime: anime[index]!, imageUrl: pictures[index]!.imageUrl });
/** Trash Bin asks in words of its own, and they are the longest. */
const keys = ['speed', 'trashBin', 'battleIq', 'support', 'combatSkills'];

type Shown = Omit<OpenQuestion, 'remainingMs'>;
function question(number: number): Shown {
  const attribute = attributes.find(({ key }) => key === keys[number - 1]) ?? attributes[number - 1]!;
  return { number, attributeKey: attribute.key, text: askFor(attribute), characters: [character(number * 2 - 2), character(number * 2 - 1)] };
}
/** A name as long as the longest ones, and the longest anime, which needs three lines on a phone. */
const longNames: Shown = {
  ...question(2),
  characters: [
    { ...character(2), name: 'Princess Wilhelmina of the Western Moon', anime: 'That Time I Got Reincarnated as a Slime' },
    { ...character(3), name: 'Bo' },
  ],
};

const closed = (number: number, isRight = true, shown = question(number)): ClosedQuestion => ({ ...shown, chosenId: shown.characters[0].characterId, isRight, feelsWrong: false });
const late = (number: number): ClosedQuestion => ({ ...question(number), chosenId: null, isRight: false, feelsWrong: false });
/** Archit's day so far, with the XP that the right answers gave. */
const day = (changes: Partial<Daily> = {}): Daily => {
  const right = (changes.closed ?? []).filter(({ isRight }) => isRight).length;
  const xp = right * 10 + (right === dailyCount ? 20 : 0);
  return { date: '2027-01-05', endsInMs: 5 * 3_600_000, count: dailyCount, closed: [], open: null, xp, level: signedIn.level, newTitles: [], ...changes };
};
const all = [1, 2, 3, 4, 5];
const asked = (shown = question(1), remainingMs = 15_000, before: ClosedQuestion[] = []) => day({ closed: before, open: { ...shown, remainingMs } });
const allRight = day({ closed: all.map((number) => closed(number)), level: { level: 10, rank: 'rival', xp: 2_270, from: 2_250, to: 2_750 }, newTitles: ['big-brain'] });

const screens: ({ name: string } & Pick<AccountsOnScreen, 'daily' | 'steps'>)[] = [
  { name: 'daily-problem' },
  { name: 'daily-intro', daily: { now: day() } },
  {
    name: 'daily-intro-problem',
    daily: { now: day() },
    steps: async (page) => {
      await button(page, 'Start').click();
      await page.getByRole('alert').waitFor();
    },
  },
  { name: 'daily-question', daily: { now: asked() } },
  { name: 'daily-question-long-names', daily: { now: asked(longNames, 15_000, [closed(1)]) } },
  { name: 'daily-question-last-seconds', daily: { now: asked(question(3), 4_000, [closed(1), closed(2)]) } },
  {
    name: 'daily-question-problem',
    daily: { now: asked(longNames, 15_000, [closed(1)]) },
    steps: async (page) => {
      await page.locator('[data-choice]').first().click();
      await page.getByRole('alert').waitFor();
    },
  },
  { name: 'daily-right', daily: { now: day({ closed: [closed(1)] }) } },
  { name: 'daily-wrong', daily: { now: day({ closed: [closed(1), closed(2, false, longNames)] }) } },
  { name: 'daily-feels-wrong', daily: { now: day({ closed: [closed(1), { ...closed(2, false), feelsWrong: true }] }) } },
  { name: 'daily-time-up', daily: { now: day({ closed: [closed(1), closed(2), late(3)] }) } },
  {
    // The last answer shows by itself before the result.
    name: 'daily-last-right',
    daily: { now: asked(question(5), 15_000, all.slice(0, 4).map((number) => closed(number))), then: allRight },
    steps: async (page) => {
      await page.locator('[data-choice]').first().click();
      await button(page, 'See the result').waitFor();
    },
  },
  { name: 'daily-summary', daily: { now: day({ closed: [closed(1), closed(2), late(3), closed(4, false), closed(5)] }) }, steps: async (page) => heading(page, '3 of 5 right').waitFor() },
  { name: 'daily-summary-all-right', daily: { now: allRight }, steps: async (page) => heading(page, '5 of 5 right').waitFor() },
];

/** In the form that the pictures use. */
export const dailyScreens: Screen[] = screens.map(({ name, ...accounts }) => ({ name, accounts: { account: signedIn, path: '/daily', ...accounts } }));
/** Only the list at the end is longer than a phone. */
export const dailyMustFit = (name: string) => name.startsWith('daily') && !name.startsWith('daily-summary');
