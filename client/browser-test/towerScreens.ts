// Every screen of the Tower, for the pictures and the layout checks. The characters are made up,
// and so is every fight: with real names, a result would say something about a real rating.

import type { Tower, TowerFight, TowerRun } from '@anime-draft/shared';
import { attributes, towerSettings } from '../../server/src/config/game.ts';
import { pictures, signedIn, testSecretTitle, type AccountsOnScreen } from './accountScreens.ts';
import { button, heading } from './browser.ts';
import type { Screen } from './madeUpRooms.ts';

type Character = NonNullable<TowerRun['card']>;
const names = ['Captain Comet', 'Ren Kurogane', 'Mira Vale', 'Old Man Tatsu', 'Yuna Hoshi', 'Baron Ash', 'Kiko', 'Doctor Marrow', 'Shin Arashi', 'Lady Ember', 'Taro', 'Sister Night', 'Juno Kaze', 'Iron Saburo', 'Little Fern', 'Professor Gale'];
const anime = ['One Piece', 'Hunter x Hunter', 'Solo Leveling', 'Fullmetal Alchemist', 'Bleach', 'Attack on Titan'];
const character = (index: number, changes: Partial<Character> = {}): Character => ({
  ...{ characterId: `tower-${index}`, name: names[index % names.length]!, title: 'The Wanderer', anime: anime[index % anime.length]!, imageUrl: pictures[index]!.imageUrl },
  ...changes,
});
/** As long as the longest ones in the game. */
const long = (index: number) => character(index, { name: 'Bertholdt Hoover (Colossal Titan)', title: 'The Warrior of Marley', anime: 'That Time I Got Reincarnated as a Slime' });

type Parts = { count: number; isLong: boolean };
const shownAttributes = (count: number) => attributes.slice(0, count).map(({ key, name, description }) => ({ key, name, description }));
const own = ({ isLong }: Parts, index: number) => (isLong ? long(index) : character(index));
const fighters = ({ isLong }: Parts, from: number, count: number) => Array.from({ length: count }, (_, index) => (isLong ? long(from + index) : character(from + index)));
const buildOf = (parts: Parts, filled = parts.count) => shownAttributes(parts.count).slice(0, filled).map(({ key }, index) => ({ attributeKey: key, character: own(parts, index) }));

/** Who got the point in each round, and how close it was. */
const wonRounds = ['you', 'you', 'tower', 'you', null, 'tower', 'you', 'you', 'tower', 'you'] as const;
const lostRounds = ['tower', 'you', 'tower', 'tower', 'you', 'tower', null, 'tower', 'you', 'tower'] as const;
const labels = ['neg', 'mid', 'extreme', 'low', 'even', 'high', 'extreme', 'mid', 'high', 'low'] as const;

/** Above the normal floors, each boss has one character more than the one below. */
const fightersOn = (floor: number): number => towerSettings.floors[floor - 1]?.fighters ?? floor - towerSettings.floors.length;

/** Without a prize, the floor had none. */
function makeFight(parts: Parts, floor: number, isWon: boolean, prize: TowerFight['prize'], hasPrize = true): TowerFight {
  const opponent = fighters(parts, 20, fightersOn(floor));
  const rounds = shownAttributes(parts.count).map(({ key }, index) => {
    const wonBy = (isWon ? wonRounds : lostRounds)[index]!;
    return { attributeKey: key, own: own(parts, index), other: opponent[index % opponent.length]!, wonBy, label: wonBy === null ? ('even' as const) : labels[index] === 'even' ? ('high' as const) : labels[index]! };
  });
  const pointsOf = (side: 'you' | 'tower') => rounds.filter(({ wonBy }) => wonBy === side).length;
  return { floor, opponent, isWon, points: { you: pointsOf('you'), tower: pointsOf('tower') }, decidedBy: 'points', rounds, prizeKey: hasPrize ? 'speed' : null, prize: isWon && hasPrize ? prize : null };
}

function makeRun(parts: Parts, changes: Partial<TowerRun> = {}): TowerRun {
  const floor = changes.floor ?? 1;
  const bossFloor = towerSettings.floors.findIndex(({ isBoss }, index) => isBoss && index >= floor - 1) + 1;
  const isOver = changes.phase === 'over';
  return {
    ...{ runId: 'made-up-climb-01', step: 12, phase: 'choose', attributes: shownAttributes(parts.count), build: buildOf(parts), card: null, floor, floorsCleared: floor - 1, opponents: [], lastFight: null, end: null, xp: 0, newTitles: [] },
    hasPrize: !isOver,
    nextBoss: isOver || bossFloor === 0 ? null : { floor: bossFloor, characters: fighters(parts, 30, towerSettings.floors[bossFloor - 1]!.fighters) },
    ...changes,
  };
}
const normal: Parts = { count: 10, isLong: false };
const longest: Parts = { count: 10, isLong: true };

const choose = (parts: Parts, floor: number): TowerRun => {
  const isBoss = towerSettings.floors[floor - 1]?.isBoss ?? true;
  return makeRun(parts, { floor, opponents: isBoss ? [fighters(parts, 30, fightersOn(floor))] : [0, 1, 2].map((index) => fighters(parts, 20 + 3 * index, fightersOn(floor))) });
};
const draft = (parts: Parts, filled: number): TowerRun => makeRun(parts, { step: filled, phase: 'draft', build: buildOf(parts, filled), card: own(parts, 15) });
const cleared = (parts: Parts, floor: number, prize: TowerFight['prize'] = 'taken', xp = 0): TowerRun => ({ ...choose(parts, floor + 1), lastFight: makeFight(parts, floor, true, prize), xp });
const over = (parts: Parts, floor: number, changes: Partial<TowerRun> = {}): TowerRun => makeRun(parts, { phase: 'over', floor, end: 'lost', lastFight: makeFight(parts, floor, false, null), ...changes });

const floors = towerSettings.floors.map(({ isBoss, fighters: count }) => ({ isBoss, fighters: count }));
/** A round stays for 10 minutes, so that a picture can be taken of it. */
const makeTower = (run: TowerRun | null, isSignedIn: boolean, lookMs = 600_000): Tower => ({
  ...{ run, floors, lookMs, resultMs: 600_000 },
  account: isSignedIn ? { bestFloor: Math.max(7, run?.floorsCleared ?? 0), runs: 12, level: signedIn.level } : null,
});

type TowerScreen = { name: string; run?: TowerRun | null; then?: TowerRun; lookMs?: number; isSignedIn?: boolean; steps?: AccountsOnScreen['steps']; isBroken?: boolean };
/** Chooses the first opponent and the prize, and fights. */
const fight: NonNullable<AccountsOnScreen['steps']> = async (page) => {
  const opponents = page.getByRole('region', { name: 'Choose an opponent' }).getByRole('button');
  if ((await opponents.count()) > 0) await opponents.first().click();
  const prize = page.locator('[data-region=build]').getByRole('button').nth(1);
  if ((await prize.count()) > 0) await prize.click();
  await page.getByRole('button', { name: /^Fight/ }).click();
  await page.locator('[data-fight-card]').first().waitFor();
};
const chosen: NonNullable<AccountsOnScreen['steps']> = async (page) => {
  await page.getByRole('region', { name: 'Choose an opponent' }).getByRole('button').nth(1).click();
  await page.locator('[data-region=build]').getByRole('button').nth(1).click();
};

/** The same screens for 8, 9 and 10 attributes. */
export const makeTowerScreens = (count: number): Screen[] =>
  toScreens([
    { name: 'tower-draft', run: draft({ count, isLong: false }, 3) },
    { name: 'tower-choose', run: choose({ count, isLong: false }, 5), steps: chosen },
    { name: 'tower-cleared', run: cleared({ count, isLong: false }, 5) },
    { name: 'tower-end', run: over({ count, isLong: false }, 6) },
  ].map((screen) => ({ ...screen, name: `${screen.name}-${count}-attributes` })));

const screens: TowerScreen[] = [
  { name: 'tower-problem', isBroken: true },
  { name: 'tower-intro', run: null },
  { name: 'tower-draft', run: draft(normal, 3) },
  { name: 'tower-draft-first', run: draft(normal, 0) },
  { name: 'tower-draft-long-names', run: draft(longest, 9) },
  { name: 'tower-choose', run: choose(normal, 2) },
  { name: 'tower-choose-fusion', run: choose(normal, 5), steps: chosen },
  { name: 'tower-choose-three', run: choose(normal, 9), steps: chosen },
  { name: 'tower-choose-three-long-names', run: choose(longest, 8), steps: chosen },
  { name: 'tower-choose-boss', run: choose(normal, 4) },
  { name: 'tower-choose-boss-long-names', run: { ...choose(longest, 4), opponents: [[{ ...long(30), name: 'Bartholomews Hoover (Colossal Titan)' }]] } },
  { name: 'tower-choose-boss-three', run: choose(normal, 10) },
  { name: 'tower-give-up', run: choose(normal, 2), steps: async (page) => (await button(page, 'Give up').click(), await heading(page, 'Give up this climb?').waitFor()) },
  { name: 'tower-fight-look', run: choose(normal, 3), then: { ...cleared(normal, 3), step: 13 }, steps: fight },
  { name: 'tower-fight-look-fusion', run: choose(normal, 8), then: { ...cleared(normal, 8), step: 13 }, steps: fight },
  { name: 'tower-fight-result', run: choose(normal, 5), then: { ...cleared(normal, 5), step: 13 }, lookMs: 50, steps: async (page) => (await fight(page), await page.locator('[data-label]').waitFor()) },
  { name: 'tower-cleared', run: cleared(normal, 5) },
  { name: 'tower-cleared-own-better', run: cleared(longest, 6, 'own-was-better') },
  { name: 'tower-cleared-xp', run: cleared(normal, 4, 'equal', 20), isSignedIn: true },
  { name: 'tower-end', run: over(normal, 6) },
  { name: 'tower-end-long-names', run: over(longest, 9, { xp: 40 }), isSignedIn: true },
  { name: 'tower-end-given-up', run: over(normal, 1, { end: 'given-up', lastFight: null, build: buildOf(normal, 4) }) },
  // Above floor 10, with a boss of 1, 5, 10 and 12 characters. These numbers say nothing about the real bosses.
  { name: 'tower-cleared-ten', run: { ...cleared(longest, 10, 'taken', 70), newTitles: ['final-boss'] }, isSignedIn: true },
  { name: 'tower-choose-high-1', run: choose(normal, 11) },
  { name: 'tower-choose-high-5', run: choose(normal, 15) },
  { name: 'tower-choose-high-10', run: choose(normal, 20) },
  { name: 'tower-choose-high-10-long-names', run: choose(longest, 20) },
  { name: 'tower-choose-high-12', run: choose(normal, 22) },
  { name: 'tower-choose-no-prize', run: { ...choose(normal, 14), hasPrize: false } },
  { name: 'tower-fight-high-1', run: choose(normal, 11), then: { ...cleared(normal, 11), step: 13 }, steps: fight },
  { name: 'tower-fight-high-5', run: choose(normal, 15), then: { ...cleared(normal, 15), step: 13 }, steps: fight },
  { name: 'tower-fight-high-10', run: choose(normal, 20), then: { ...cleared(normal, 20), step: 13 }, steps: fight },
  { name: 'tower-fight-high-12', run: choose(normal, 22), then: { ...cleared(normal, 22), step: 13 }, steps: fight },
  { name: 'tower-fight-high-10-long-names', run: choose(longest, 20), then: { ...cleared(longest, 20), step: 13 }, lookMs: 50, steps: async (page) => (await fight(page), await page.locator('[data-label]').waitFor()) },
  { name: 'tower-end-beaten', run: over(normal, 13, { end: 'beaten', floorsCleared: 13, lastFight: makeFight(normal, 13, true, null, false), xp: 70, newTitles: ['secret'], secretTitle: testSecretTitle }), isSignedIn: true },
];

function toScreens(list: TowerScreen[]): Screen[] {
  return list.map(({ name, run = null, then, lookMs, isSignedIn = false, steps, isBroken }) => ({
    name,
    accounts: {
      account: isSignedIn ? signedIn : null,
      path: '/tower',
      ...(isBroken ? {} : { tower: { now: makeTower(run, isSignedIn, lookMs), ...(then && { then: makeTower(then, isSignedIn, lookMs) }) } }),
      ...(steps && { steps }),
    },
  }));
}
export const towerScreens: Screen[] = toScreens(screens);
