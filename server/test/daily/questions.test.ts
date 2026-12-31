// Drawing a day's questions. All characters and ratings here are made up.

import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { test } from 'node:test';
import { attributes, dailyCount, dailySettings } from '../../src/config/game.ts';
import { askFor, drawQuestions } from '../../src/daily/questions.ts';
import type { CatalogueCharacter } from '../../src/persistence/characterCatalogue.ts';

const random = (max: number) => randomInt(max);

function makeCharacter(index: number, rate: (column: number) => number, isHidden = false): CatalogueCharacter {
  return {
    ...{ slug: `c-${index}`, name: `Character ${index}`, title: 'The Tester', anime: 'Test', categoryKey: 'test', imageUrl: 'https://example.com/a.png', ratingVersion: 1, isHidden },
    ratings: Object.fromEntries(attributes.map(({ key }, column) => [key, rate(column)])),
  };
}
const many = Array.from({ length: 60 }, (_, index) => makeCharacter(index, (column) => (index * 17 + column * 29) % 101, index % 6 === 0));

test('1 easy, 2 medium and 2 hard questions, with different attributes and characters, and nobody hidden', () => {
  const orders = new Set<string>();
  for (let round = 0; round < 500; round += 1) {
    const questions = drawQuestions(many, attributes, random);
    assert.ok(questions);
    assert.equal(questions.length, 5);
    assert.deepEqual(questions.map(({ kind }) => kind).sort(), ['easy', 'hard', 'hard', 'medium', 'medium']);
    orders.add(questions.map(({ kind }) => kind).join());
    assert.equal(new Set(questions.map(({ attributeKey }) => attributeKey)).size, 5);
    const ids = questions.flatMap(({ characters }) => characters.map(({ characterId }) => characterId));
    assert.equal(new Set(ids).size, 10);
    for (const { attributeKey, characters, answerId, kind } of questions) {
      const [left, right] = characters.map(({ characterId }) => many.find(({ slug }) => slug === characterId)!);
      assert.ok(!left!.isHidden && !right!.isHidden);
      const gap = left!.ratings[attributeKey]! - right!.ratings[attributeKey]!;
      assert.equal(answerId, (gap > 0 ? left! : right!).slug, 'the right answer has the higher rating');
      const { from, to } = dailySettings.kinds.find(({ key }) => key === kind)!;
      assert.ok(Math.abs(gap) >= from && Math.abs(gap) <= to);
      for (const character of characters) assert.deepEqual(Object.keys(character).sort(), ['anime', 'characterId', 'imageUrl', 'name']);
    }
  }
  assert.equal(orders.size, 30, 'every order of the kinds happens, so the first one isn’t always easy');
});

test('the right answer is on the left as often as on the right, also when one character is far above the rest', () => {
  // One far above everyone: whoever is drawn first is nearly always one of the others.
  const uneven = [...Array.from({ length: 40 }, (_, index) => makeCharacter(index, (column) => 10 + ((index + column) % 41))), makeCharacter(99, () => 95)];
  let left = 0;
  let all = 0;
  for (let round = 0; round < 2_000; round += 1) {
    for (const { characters, answerId } of drawQuestions(uneven, attributes, random) ?? []) {
      all += 1;
      if (characters[0].characterId === answerId) left += 1;
    }
  }
  assert.equal(all, 10_000);
  assert.ok(Math.abs(left / all - 0.5) < 0.03, `${left} of ${all} on the left`);
});

test('too few characters, or ratings too close together, give no questions and no endless search', () => {
  assert.equal(drawQuestions([], attributes, random), null);
  assert.equal(drawQuestions(many.slice(0, 9), attributes, random), null);
  assert.equal(drawQuestions(many.map((character) => ({ ...character, isHidden: true })), attributes, random), null);
  assert.equal(drawQuestions(Array.from({ length: 60 }, (_, index) => makeCharacter(index, () => 50)), attributes, random), null);
  assert.equal(drawQuestions(many, attributes.slice(0, 4), random), null, 'five different attributes');
});

test('the words of the questions', () => {
  assert.equal(dailyCount, 5);
  assert.equal(askFor({ key: 'speed', name: 'Speed' }), 'Who has more Speed?');
  const trash = attributes.find(({ key }) => key === 'trashBin')!;
  assert.equal(askFor(trash), 'Trash Bin: who loses more often?', 'a high rating there means losing often');
  for (const attribute of attributes) assert.ok(askFor(attribute).includes(attribute.name) && askFor(attribute).length <= 34, attribute.name);
});
