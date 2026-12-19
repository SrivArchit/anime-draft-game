import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildCatalogue } from '../src/persistence/characterCatalogue.ts';

const makeCharacters = (anime: string, count: number) =>
  Array.from({ length: count }, (_, index) => ({
    slug: `${anime}-${index}`,
    name: `${anime} ${index}`,
    title: 'The Tester',
    anime,
    imageUrl: 'https://example.com/a.png',
    ratings: {},
    ratingVersion: 1,
  }));

test('an anime with 10 characters is a category and smaller ones share Special Mentions', () => {
  const { characters, categories } = buildCatalogue([
    ...makeCharacters('One Piece', 10),
    ...makeCharacters('Bleach', 9),
    ...makeCharacters('Death Note', 1),
  ]);
  assert.deepEqual(categories, [
    { key: 'one-piece', name: 'One Piece', characterCount: 10 },
    { key: 'special-mentions', name: 'Special Mentions', characterCount: 10 },
  ]);
  const light = characters.find(({ anime }) => anime === 'Death Note');
  assert.equal(light?.categoryKey, 'special-mentions');
});

test('there is no Special Mentions category when every anime is large enough', () => {
  const { categories } = buildCatalogue(makeCharacters('Naruto', 12));
  assert.deepEqual(categories, [{ key: 'naruto', name: 'Naruto', characterCount: 12 }]);
});
