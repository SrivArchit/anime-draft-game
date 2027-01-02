// The bosses above the normal floors. Everyone here is made up, and so are the floors.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { attributes } from '../../src/config/game.ts';
import { bossSize, buildBosses, countBests, findPartner, firstBossFloor, fuse, gain } from '../../src/tower/bosses.ts';
import { cutPart, sortByScore } from '../../src/tower/draw.ts';
import { bossCast, cast, makeCharacter, withFloors } from './towerTest.ts';

test('gain counts only what is better, findPartner takes the one who adds the most, and fuse keeps the better ratings', () => {
  assert.equal(gain([90, 20], [95, 30]), 15);
  assert.equal(gain([90, 20], [10, 80]), 60);
  assert.equal(gain([90, 20], [90, 20]), 0);

  assert.equal(findPartner([90, 20], [[95, 30], [10, 80], [91, 21]]), 1);
  assert.equal(findPartner([90, 20], [[10, 80], [0, 80]]), 0, 'the first one if two add the same');
  assert.equal(findPartner([90, 80], [[90, 80], [10, 20]]), -1, 'nobody can improve this fighter');
  assert.equal(findPartner([90, 80], []), -1);

  const [a, b] = [[90, 20], [10, 80]];
  assert.deepEqual(fuse(a, b), [90, 80]);
  assert.deepEqual([a, b], [[90, 20], [10, 80]], 'neither of them changes');
});

test('a boss starts with the character from the sheet and takes the best partners from its own part', () => {
  const bosses = buildBosses(bossCast, attributes)!;
  const byScore = sortByScore(bossCast, attributes);
  const ratings = ({ ratings: own }: (typeof bossCast)[number]) => attributes.map(({ key }) => own[key]!);
  assert.equal(bosses.length, 3);

  bosses.forEach((boss, index) => {
    const floor = firstBossFloor + index;
    const [first, ...partners] = boss;
    assert.equal(first!.towerFloor!.floor, floor);
    assert.ok(boss.length <= bossSize(floor));
    assert.equal(new Set(boss).size, boss.length, 'nobody twice in one boss');
    const part = first!.towerFloor!.part ? cutPart(byScore, first!.towerFloor!.part) : [];
    let fighter = ratings(first!);
    for (const partner of partners) {
      assert.ok(part.includes(partner));
      assert.ok(part.every((other) => gain(fighter, ratings(other)) <= gain(fighter, ratings(partner))), 'nobody in the part adds more');
      fighter = fuse(fighter, ratings(partner));
    }
    if (boss.length < bossSize(floor)) assert.equal(findPartner(fighter, part.map(ratings)), -1, 'a smaller boss only when nobody adds anything');
  });
  assert.equal(countBests(bosses.at(-1)!, bossCast, attributes), attributes.length);
});

test('building changes no rating, and gives the same bosses every time', () => {
  const before = structuredClone(bossCast);
  const bosses = buildBosses(bossCast, attributes)!;
  assert.deepEqual(bossCast, before);
  assert.deepEqual(buildBosses([...bossCast].reverse(), attributes), bosses, 'in whatever order the characters come');
});

test('a boss can share characters with another one, and stops early when nobody adds anything', () => {
  const keys = attributes.length;
  const strong = makeCharacter('strong', () => 90);
  const weak = Array.from({ length: 6 }, (_, index) => makeCharacter(`weak-${index}`, (column) => (column === index % keys ? 95 : 10)));
  const list = withFloors([strong, ...weak, makeCharacter('second', () => 20), makeCharacter('third', () => 20)], { strong: null, second: [0, 100], third: [0, 100] });
  const bosses = buildBosses(list, attributes)!;
  assert.deepEqual(bosses.map((boss) => boss.map(({ slug }) => slug)[1]), [undefined, 'strong', 'strong']);

  const all = makeCharacter('all', () => 100);
  const alone = withFloors([all, makeCharacter('b', () => 100), ...weak], { all: null, b: [0, 100] });
  assert.deepEqual(buildBosses(alone, attributes)!.map((boss) => boss.length), [1, 1]);
});

test('without bosses in the sheet there are none, and if one is missing there are none either', () => {
  assert.deepEqual(buildBosses(cast, attributes), []);
  const without = (floor: number) => bossCast.filter(({ towerFloor }) => towerFloor?.floor !== floor);
  for (const floor of [firstBossFloor, firstBossFloor + 1, firstBossFloor + 2]) assert.equal(buildBosses(without(floor), attributes), null, `floor ${floor}, also the last one`);
  const twice = bossCast.map((character, index) => (index === 5 ? { ...character, towerFloor: { floor: firstBossFloor, lastFloor: firstBossFloor + 2, part: null } } : character));
  assert.equal(buildBosses(twice, attributes), null);
});
