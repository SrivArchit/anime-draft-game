// The rules of the Tower: who waits where, fights, prizes, XP and what the player may see.

import { towerSchema } from '@anime-draft/shared';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attributes, towerSettings } from '../../src/config/game.ts';
import { buildBosses } from '../../src/tower/bosses.ts';
import { countNeeded, drawRun, findPart, scoreOf, type TowerCharacter } from '../../src/tower/draw.ts';
import { comparePrize, fight, fighterFor } from '../../src/tower/fight.ts';
import { countRun, describeTower, fightOpponent, giveUp, makeRun, noRecord, payFloor, placeCard, type SavedRun, type TowerProgress } from '../../src/tower/tower.ts';
import { seededRandom } from '../domain/simulateMatch.ts';
import { bossCast, cast, day, drawnRun, makeCast, makeCharacter, newRun, placeAll, rate, unevenAttributes } from './towerTest.ts';

const first = () => 0;
const firstKey = attributes[0]!.key;
const noProgress: TowerProgress = { xp: 0, record: {}, titles: [], titleCounts: {}, tower: noRecord };

const person = (characterId: string, ...ratings: number[]): TowerCharacter => ({
  ...{ characterId, name: characterId, title: '', anime: 'Test', imageUrl: 'https://example.com/a.png' },
  ratings: Object.fromEntries(['a', 'b', 'c'].map((key, index) => [key, ratings[index] ?? 0])),
});
const three = [50, 30, 20].map((weight, index) => ({ key: 'abc'[index]!, name: 'abc'[index]!, description: '', weight }));
/** One character for each of three attributes, with this rating there. */
const buildOf = (...ratings: number[]) => new Map(three.map(({ key }, index) => [key, person(`own-${key}`, ...ratings.map((rating, column) => (column === index ? rating : 0)))]));

test('ten floors, with one boss on 4, 7 and 10, and fusions from 5 and from 8', () => {
  const { floors, cards } = drawnRun(seededRandom(1));
  assert.equal(cards.length, attributes.length);
  assert.deepEqual(floors.map((floor) => floor.length), [3, 3, 3, 1, 3, 3, 1, 3, 3, 1]);
  assert.deepEqual(floors.map((floor) => floor.map((opponent) => opponent.length)[0]), [1, 1, 1, 1, 2, 2, 2, 3, 3, 3]);
  assert.equal(countNeeded(10), 55);
});

test('in 2,000 runs nobody comes twice, everyone stands in the right part, and everyone can be a card', () => {
  const random = seededRandom(2);
  const places = new Map([...cast].sort((a, b) => score(a.ratings) - score(b.ratings) || (a.slug < b.slug ? -1 : 1)).map(({ slug }, index) => [slug, index]));
  const cards = new Set<string>();
  for (let round = 0; round < 2_000; round += 1) {
    const drawn = drawnRun(random, unevenAttributes);
    const everyone = [...drawn.cards, ...drawn.floors.flat(2)].map(({ characterId }) => characterId);
    assert.equal(new Set(everyone).size, 55);
    for (const { characterId } of drawn.cards) cards.add(characterId);
    drawn.floors.forEach((floor, index) => {
      const { from, to } = towerSettings.floors[index]!;
      for (const { characterId } of floor.flat()) assert.ok(places.get(characterId)! >= (from / 100) * 300 && places.get(characterId)! < (to / 100) * 300, `floor ${index + 1}`);
    });
  }
  assert.equal(cards.size, 300);
});
const score = (ratings: Record<string, number>) => scoreOf(unevenAttributes, (key) => ratings[key]!);

test('a part with too few unused characters grows at both ends, and only as far as it must', () => {
  const list = Array.from({ length: 20 }, (_, index) => ({ slug: `${index}` }));
  const floor = { from: 40, to: 60, fighters: 1, isBoss: false };
  const slugs = (used: string[], more = {}) => findPart(list, { ...floor, ...more } as never, new Set(used)).map(({ slug }) => slug);
  assert.deepEqual(slugs([]), ['8', '9', '10', '11']);
  assert.deepEqual(slugs(['8']), ['9', '10', '11'], 'three are enough');
  assert.deepEqual(slugs(['8', '9']), ['7', '10', '11', '12']);
  assert.deepEqual(slugs(['17', '18', '19'], { from: 85, to: 100, isBoss: true }), ['16'], 'at the top it can only grow down');
  // The smallest cast that is enough: every run uses everyone.
  const few = makeCast(55);
  for (let seed = 1; seed < 200; seed += 1) assert.equal(new Set([drawnRun(seededRandom(seed), attributes, few)].flatMap(({ cards, floors }) => [...cards, ...floors.flat(2)]).map(({ characterId }) => characterId)).size, 55);
  assert.equal(drawRun(few.slice(1), attributes, first), null, 'one too few');
  assert.equal(drawRun([], attributes, first), null);
});

test('a fight: the higher rating gets the point, a fusion sends its best, and equal ratings give none', () => {
  const opponent = [person('x', 90, 10, 50), person('y', 20, 60, 50)];
  assert.deepEqual(['a', 'b', 'c'].map((key) => fighterFor(opponent, key).characterId), ['x', 'y', 'x']);
  const { rounds, points, isWon, decidedBy } = fight(three, buildOf(40, 75, 50), opponent, first);
  const shown = Object.fromEntries(rounds.map(({ attributeKey, ...round }) => [attributeKey, round]));
  assert.deepEqual(shown, {
    a: { ownId: 'own-a', otherId: 'x', wonBy: 'tower', label: 'neg' },
    b: { ownId: 'own-b', otherId: 'y', wonBy: 'you', label: 'mid' },
    c: { ownId: 'own-c', otherId: 'x', wonBy: null, label: 'even' },
  });
  assert.deepEqual([points, isWon, decidedBy], [{ you: 1, tower: 1 }, false, 'score'], 'Strength weighs more');
});

test('more points win, then the higher weighted score, and then the player', () => {
  const resultOf = (own: number[], other: number[]) => {
    const { points, isWon, decidedBy } = fight(three, buildOf(...own), [person('x', ...other)], first);
    return [points.you, points.tower, isWon, decidedBy];
  };
  assert.deepEqual(resultOf([0, 60, 60], [100, 50, 50]), [2, 1, true, 'points'], 'also with the lower score');
  assert.deepEqual(resultOf([100, 50, 50], [0, 60, 60]), [1, 2, false, 'points']);
  assert.deepEqual(resultOf([60, 50, 50], [50, 60, 50]), [1, 1, true, 'score']);
  assert.deepEqual(resultOf([50, 60, 50], [60, 50, 50]), [1, 1, false, 'score']);
  assert.deepEqual(resultOf([60, 50, 0], [57, 55, 0]), [1, 1, true, 'equal'], '3 x 50 against 5 x 30');
  assert.deepEqual(resultOf([50, 50, 50], [50, 50, 50]), [0, 0, true, 'equal']);
});

test('the prize comes only if it is better', () => {
  assert.equal(comparePrize(person('own', 50), person('x', 51), 'a'), 'taken');
  assert.equal(comparePrize(person('own', 50), person('x', 49), 'a'), 'own-was-better');
  assert.equal(comparePrize(person('own', 50), person('x', 50), 'a'), 'equal');
});

test('the draft: one card for each attribute, and no place twice', () => {
  let run = newRun(drawnRun(seededRandom(3)));
  assert.equal(placeCard(run, 'luck'), null);
  assert.equal(fightOpponent(run, { opponent: 0, prizeKey: firstKey }, first), null, 'not before the last card');
  for (const [index, { key }] of [...attributes].reverse().entries()) {
    assert.equal(run.state.phase, 'draft');
    const next = placeCard(run, key);
    assert.ok(next);
    assert.deepEqual([next.step, next.state.build.at(-1)], [index + 1, { attributeKey: key, characterId: run.drawn.cards[index]!.characterId }]);
    assert.equal(placeCard(next, key), null, 'taken');
    run = next;
  }
  assert.deepEqual([run.state.phase, run.state.floor], ['choose', 1]);
});

test('a whole climb: one fight on every floor, no prize at the top, and then the Tower is beaten', () => {
  const drawn = drawnRun(seededRandom(4));
  let run = placeAll(newRun(rate(drawn, 90, 50)));
  for (let floor = 1; floor <= 10; floor += 1) {
    assert.deepEqual([run.state.floor, run.state.phase], [floor, 'choose']);
    const isTop = floor === 10;
    for (const wrong of [{ opponent: 3, prizeKey: firstKey }, { opponent: 0, prizeKey: isTop ? firstKey : null }, { opponent: 0, prizeKey: 'luck' }]) assert.equal(fightOpponent(run, wrong, first), null);
    if ([4, 7, 10].includes(floor)) assert.equal(fightOpponent(run, { opponent: 1, prizeKey: isTop ? null : firstKey }, first), null, 'a boss is alone');
    const next = fightOpponent(run, { opponent: 0, prizeKey: isTop ? null : firstKey }, first);
    assert.ok(next);
    assert.deepEqual([next.state.floorsCleared, next.state.lastFight?.prize, next.step], [floor, isTop ? null : 'own-was-better', run.step + 1]);
    assert.deepEqual(next.state.build, run.state.build);
    run = next;
  }
  assert.deepEqual([run.state.phase, run.state.end, run.state.floor], ['over', 'beaten', 10]);
  assert.deepEqual([fightOpponent(run, { opponent: 0, prizeKey: null }, first), giveUp(run), placeCard(run, firstKey)], [null, null, null]);
});

/** A climb with three made-up bosses above floor 10. */
const bosses = buildBosses(bossCast, attributes)!;
const drawnWithBosses = (seed: number) => drawRun(bossCast, attributes, seededRandom(seed), bosses)!;

test('above floor 10 the same bosses wait in every run, and the prizes go on until the last floor', () => {
  const [one, other] = [drawnWithBosses(20), drawnWithBosses(21)];
  assert.equal(one.floors.length, 13);
  assert.notDeepEqual(one.floors.slice(0, 10), other.floors.slice(0, 10));
  assert.deepEqual(one.floors.slice(10), other.floors.slice(10));
  assert.deepEqual(one.floors.slice(10).map((floor) => floor.map((boss) => boss.map(({ characterId }) => characterId))), bosses.map((boss) => [boss.map(({ slug }) => slug)]));
  assert.ok(one.floors.flat(2).every((character) => !('towerFloor' in character)), 'copied by name');
  one.floors[10]![0]![0]!.ratings[firstKey] = -1;
  assert.notEqual(other.floors[10]![0]![0]!.ratings[firstKey], -1, 'each run has its own copy');

  let run = placeAll(newRun(rate(other, 90, 50)));
  for (let floor = 1; floor <= 13; floor += 1) {
    const isLast = floor === 13;
    const { hasPrize, nextBoss, opponents, floor: shown } = describeTower(run, null).run!;
    assert.deepEqual([shown, hasPrize, nextBoss === null], [floor, !isLast, floor > 10]);
    if (floor > 10) assert.equal(opponents.length, 1);
    assert.equal(fightOpponent(run, { opponent: 0, prizeKey: isLast ? firstKey : null }, first), null);
    run = fightOpponent(run, { opponent: 0, prizeKey: isLast ? null : firstKey }, first)!;
    assert.equal(run.state.end, isLast ? 'beaten' : null);
  }
  assert.equal(describeTower(run, null).run!.hasPrize, false);
});

test('the last floor: a draw in every round beats it, and one lower rating loses', () => {
  const key = attributes[3]!.key;
  /** On the last floor, with the best rating everywhere but perhaps in one attribute. */
  const fightLast = (weakest: number) => {
    const drawn = rate(drawnWithBosses(22), 100, 100);
    const run = placeAll(newRun(drawn));
    const weak = run.state.build.find(({ attributeKey }) => attributeKey === key)!.characterId;
    // That character may stand in a boss too, so only the card's own copy would not be enough.
    const own = { ...drawn.cards.find(({ characterId }) => characterId === weak)!, characterId: 'the-weak-one' };
    own.ratings = { ...own.ratings, [key]: weakest };
    const cards = drawn.cards.map((card) => (card.characterId === weak ? own : card));
    const build = run.state.build.map((slot) => (slot.attributeKey === key ? { ...slot, characterId: own.characterId } : slot));
    return fightOpponent({ ...run, drawn: { ...drawn, cards }, state: { ...run.state, build, floor: 13, floorsCleared: 12 } }, { opponent: 0, prizeKey: null }, first)!;
  };
  const even = fightLast(100).state;
  assert.deepEqual([even.end, even.floorsCleared, even.lastFight?.points, even.lastFight?.decidedBy, even.lastFight?.isWon], ['beaten', 13, { you: 0, tower: 0 }, 'equal', true]);
  const lower = fightLast(99).state;
  assert.deepEqual([lower.end, lower.floorsCleared, lower.lastFight?.points], ['lost', 12, { you: 0, tower: 1 }]);
});

test('no message names a later boss, or says how many floors there are', () => {
  const normal = drawnRun(seededRandom(23), attributes, bossCast);
  const drawn = drawnWithBosses(23);
  // With and without bosses, every message up to floor 9 is the same, and on floor 10 only the prize is new.
  let [run, plain] = [placeAll(newRun(rate(drawn, 90, 50))), placeAll(newRun(rate(normal, 90, 50)))];
  for (let floor = 1; floor <= 9; floor += 1) {
    assert.deepEqual(describeTower(run, null), describeTower(plain, null), `floor ${floor}`);
    [run, plain] = [run, plain].map((one) => fightOpponent(one, { opponent: 0, prizeKey: firstKey }, first)!) as [SavedRun, SavedRun];
  }
  const onTen = describeTower(run, null);
  assert.deepEqual({ ...onTen, run: { ...onTen.run!, hasPrize: false } }, describeTower(plain, null));

  for (let floor = 10; floor <= 13; floor += 1) {
    const tower = towerSchema.parse(describeTower(run, null));
    assert.equal(tower.floors.length, 10);
    const seen = new Set([tower.run!.build, tower.run!.opponents, tower.run!.lastFight].flatMap((part) => [...JSON.stringify(part).matchAll(/"characterId":"([^"]+)"/g)].map(([, id]) => id)));
    const all = new Set([...JSON.stringify(tower).matchAll(/"characterId":"([^"]+)"/g)].map(([, id]) => id));
    assert.deepEqual([...all].filter((id) => !seen.has(id)), [], 'only the build, this floor and the last fight');
    const later = new Set(drawn.floors.slice(floor).flat(2).map(({ characterId }) => characterId).filter((id) => !drawn.floors[floor - 1]!.flat().some(({ characterId }) => characterId === id)));
    assert.deepEqual(tower.run!.opponents.flat().filter(({ characterId }) => later.has(characterId)), []);
    assert.doesNotMatch(JSON.stringify({ ...tower, run: { ...tower.run!, attributes: [], build: [], opponents: [], lastFight: null, runId: '' } }), floor < 13 ? /\b13\b|towerFloor|lastFloor|rating/ : /towerFloor|lastFloor|rating/);
    run = fightOpponent(run, { opponent: 0, prizeKey: floor === 13 ? null : firstKey }, first)!;
  }
});

test('a better prize takes the place of the own character, and a lost fight ends the run', () => {
  const drawn = rate(drawnRun(seededRandom(5)), 60, 50);
  const key = attributes[2]!.key;
  const strong = drawn.floors[0]![1]![0]!;
  strong.ratings = { ...strong.ratings, [key]: 99 };
  const run = placeAll(newRun(drawn));
  const won = fightOpponent(run, { opponent: 1, prizeKey: key }, first)!;
  assert.equal(won.state.lastFight?.prize, 'taken');
  assert.deepEqual(won.state.build.filter(({ characterId }) => characterId === strong.characterId), [{ attributeKey: key, characterId: strong.characterId }]);
  assert.equal(won.state.build.length, 10);

  const lost = fightOpponent(placeAll(newRun(rate(drawn, 40, 50))), { opponent: 0, prizeKey: key }, first)!;
  assert.deepEqual([lost.state.phase, lost.state.end, lost.state.floorsCleared, lost.state.lastFight?.prize, lost.state.floor], ['over', 'lost', 0, null, 1]);
  assert.equal(giveUp(newRun(drawn))?.state.end, 'given-up', 'also in the draft');
});

/** As if it had just cleared this floor. */
const cleared = (floor: number, onDay = day): SavedRun => {
  const run = makeRun({ ownerKey: 'account:rin', runId: 'run-run-run-run1', day: onDay, drawn: drawnRun(first) }, new Date(0));
  return { ...run, state: { ...run.state, floorsCleared: floor, ...{ phase: 'choose', floor: floor + 1 } } };
};

test('XP: 5 for a floor, 20 more for the top, and only the best run of a day counts', () => {
  /** What a run that cleared this many floors gave, and the account after it. */
  function climb(progress: TowerProgress, floors: number, onDay = day): [number, TowerProgress] {
    let after = countRun(progress);
    let xp = 0;
    for (let floor = 1; floor <= floors; floor += 1) {
      const paid = payFloor(cleared(floor, onDay), after);
      after = paid.progress;
      xp += paid.run.state.xp;
    }
    return [xp, after];
  }
  const [three, afterThree] = climb(noProgress, 3);
  assert.deepEqual([three, afterThree.tower], [15, { bestFloor: 3, runs: 1, paidDay: day, paidFloor: 3 }]);
  const [worse, afterWorse] = climb(afterThree, 2);
  assert.deepEqual([worse, afterWorse.tower.bestFloor, afterWorse.tower.runs], [0, 3, 2]);
  const [five, afterFive] = climb(afterWorse, 5);
  assert.equal(five, 10, 'only for floors 4 and 5');
  const [top, afterTop] = climb(afterFive, 10);
  assert.deepEqual([top, afterTop.xp, afterTop.titles], [45, 70, ['final-boss']]);
  const [again, afterAgain] = climb(afterTop, 10);
  assert.deepEqual([again, afterAgain.xp, afterAgain.titles, afterAgain.titleCounts], [0, 70, ['final-boss'], { 'final-boss': 2 }]);
  // Floors above 10 count for the record and give nothing else, also on a new day.
  const [higher, afterHigher] = climb(afterAgain, 12);
  assert.deepEqual([higher, afterHigher.xp, afterHigher.titles, afterHigher.tower], [0, 70, ['final-boss'], { bestFloor: 12, runs: 6, paidDay: day, paidFloor: 10 }]);
  const [tomorrow, afterTomorrow] = climb(afterHigher, 12, '2027-01-07');
  assert.deepEqual([tomorrow, afterTomorrow.tower], [70, { bestFloor: 12, runs: 7, paidDay: '2027-01-07', paidFloor: 10 }]);
  const [next, afterNext] = climb(afterAgain, 1, '2027-01-06');
  assert.deepEqual([next, afterNext.tower], [5, { bestFloor: 10, runs: 6, paidDay: '2027-01-06', paidFloor: 1 }]);
});

test('the secret title: only for the last floor above the normal ones, only once, and only if it has a name', () => {
  const end = (floors: number, end: 'beaten' | 'lost' = 'beaten'): SavedRun => {
    const run = cleared(floors);
    return { ...run, state: { ...run.state, phase: 'over', end, floor: floors } };
  };
  const titlesAfter = (run: SavedRun, hasName: boolean, before = noProgress) => payFloor(run, before, hasName);
  assert.deepEqual(titlesAfter(end(13), true).run.state.newTitles, ['secret']);
  assert.deepEqual(titlesAfter(end(13), true).progress.titles, ['secret']);
  assert.deepEqual(titlesAfter(end(13), true, { ...noProgress, titles: ['secret'] }).run.state.newTitles, []);
  assert.deepEqual(titlesAfter(end(13), false).progress.titles, []);
  assert.deepEqual(titlesAfter(cleared(12), true).progress.titles, [], 'not for any other floor');
  assert.deepEqual(titlesAfter(end(10), true).progress.titles, ['final-boss'], 'not in a climb that ends on floor 10');

  const won = titlesAfter(end(13), true);
  const shown = towerSchema.parse(describeTower(won.run, won.progress, 'The Test Crown')).run!;
  assert.deepEqual([shown.newTitles, shown.secretTitle], [['secret'], 'The Test Crown']);
  const hidden = towerSchema.parse(describeTower(won.run, won.progress, null)).run!;
  assert.deepEqual([hidden.newTitles, 'secretTitle' in hidden], [[], false], 'without a name it isn’t shown');
  assert.ok(!('secretTitle' in describeTower(end(12, 'lost'), noProgress, 'The Test Crown').run!));
});

test('before the first fight, no message depends on a rating', () => {
  const drawn = drawnRun(seededRandom(6), unevenAttributes);
  const random = seededRandom(7);
  /** Every character's ratings, moved to other attributes. */
  const mix = (character: TowerCharacter): TowerCharacter => {
    const values = Object.values(character.ratings);
    return { ...character, ratings: Object.fromEntries(Object.keys(character.ratings).map((key) => [key, values.splice(random(values.length), 1)[0]!])) };
  };
  const mixed = { ...drawn, cards: drawn.cards.map(mix), floors: drawn.floors.map((floor) => floor.map((opponent) => opponent.map(mix))) };
  assert.notDeepEqual(mixed, drawn);
  const messages = (start: SavedRun) => {
    const seen = [describeTower(start, null)];
    for (let run = start; run.state.phase === 'draft'; ) {
      run = placeCard(run, attributes[run.state.build.length]!.key)!;
      seen.push(describeTower(run, null));
    }
    return seen;
  };
  const seen = messages(newRun(drawn));
  assert.equal(seen.length, 11);
  assert.deepEqual(messages(newRun(mixed)), seen);
  // With equal weights a total stays the same, so mixing before the draw changes nothing either.
  const mixedCast = cast.map((character) => ({ ...character, ratings: mix(drawn.cards[0]! && { ...drawn.cards[0]!, ratings: character.ratings }).ratings }));
  assert.deepEqual(messages(newRun(drawnRun(seededRandom(8), attributes, mixedCast))), messages(newRun(drawnRun(seededRandom(8)))));
});

test('the player sees the card to place, this floor and the next boss, and nobody else', () => {
  const drawn = drawnRun(seededRandom(9));
  let run = newRun(rate(drawn, 90, 50));
  const everyone = [...drawn.cards, ...drawn.floors.flat(2)].map(({ characterId }) => characterId);
  const seenIn = (saved: SavedRun) => {
    const text = JSON.stringify(towerSchema.parse(describeTower(saved, null)));
    for (const word of ['rating', 'weight', 'total', 'score"', 'drawn', 'expires', 'rin']) assert.ok(!text.toLowerCase().includes(word), word);
    return new Set(everyone.filter((id) => text.includes(`"${id}"`)));
  };
  const allowed = new Set<string>();
  const allow = (characters: TowerCharacter[]) => characters.forEach(({ characterId }) => allowed.add(characterId));
  for (const [index, { key }] of attributes.entries()) {
    allow([drawn.cards[index]!, ...drawn.floors[3]![0]!]);
    assert.deepEqual(seenIn(run), allowed);
    run = placeCard(run, key)!;
  }
  for (let floor = 1; floor <= 10; floor += 1) {
    const boss = drawn.floors[floor <= 4 ? 3 : floor <= 7 ? 6 : 9]![0]!;
    const own = run.state.build.map(({ characterId }) => characterId);
    const last = floor > 1 ? drawn.floors[floor - 2]![0]! : [];
    const expected = new Set([...own, ...[...boss, ...last, ...drawn.floors[floor - 1]!.flat()].map(({ characterId }) => characterId)]);
    assert.deepEqual(new Set([...seenIn(run)].sort()), new Set([...expected].sort()), `floor ${floor}`);
    run = fightOpponent(run, { opponent: 0, prizeKey: floor === 10 ? null : firstKey }, first)!;
  }
  assert.ok([...seenIn(run)].length >= 13);
  const lost = describeTower(fightOpponent(placeAll(newRun(rate(drawn, 1, 50))), { opponent: 0, prizeKey: firstKey }, first), noProgress).run!;
  assert.deepEqual([lost.opponents, lost.nextBoss, lost.end], [[], null, 'lost']);
});

test('the message about a fight says who won each round, and nothing about how far apart they were but the label', () => {
  const key = attributes[1]!.key;
  const run = fightOpponent(placeAll(newRun(rate(drawnRun(seededRandom(10)), 90, 50))), { opponent: 2, prizeKey: key }, first)!;
  const { lastFight } = describeTower(run, null).run!;
  assert.deepEqual(Object.keys(lastFight!).sort(), ['decidedBy', 'floor', 'isWon', 'opponent', 'points', 'prize', 'prizeKey', 'rounds']);
  for (const round of lastFight!.rounds) assert.deepEqual([Object.keys(round).sort(), round.wonBy, round.label], [['attributeKey', 'label', 'other', 'own', 'wonBy'], 'you', 'neg']);
  assert.deepEqual([lastFight!.points, lastFight!.prizeKey, lastFight!.floor], [{ you: 10, tower: 0 }, key, 1]);
});

test('a wider range of ratings never makes a fight break: 300 random climbs', () => {
  const random = seededRandom(11);
  const wild = Array.from({ length: 80 }, (_, index) => makeCharacter(`w-${index}`, () => random(101)));
  for (let round = 0; round < 300; round += 1) {
    let run = placeAll(newRun(drawnRun(random, unevenAttributes, wild)));
    while (run.state.phase === 'choose') {
      const options = run.drawn.floors[run.state.floor - 1]!.length;
      run = fightOpponent(run, { opponent: random(options), prizeKey: run.state.floor === 10 ? null : attributes[random(10)]!.key }, random)!;
      towerSchema.parse(describeTower(run, noProgress));
      assert.equal(new Set(run.state.build.map(({ characterId }) => characterId)).size, 10);
    }
  }
});
