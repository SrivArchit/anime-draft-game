import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { readCharacterSheet } from '../scripts/characterSheet.ts';

const header = 'Id,Anime Name,Name,Strength,Speed,Durability,Abilities,Support,IQ,Battle IQ,Aura,Img Src,Vid Src,Sound Src';
const sheet = (...rows: string[]) => [header, ...rows].join('\n');
const validRow = 'solo-leveling-sung-jinwoo,Solo Leveling,Sung Jinwoo,95,96,92,96,78,82,92,100,https://example.com/a.png,,';

test('the sample sheet is valid', () => {
  const csv = readFileSync(new URL('../data/characters.sample.csv', import.meta.url), 'utf8');
  const { characters, errors } = readCharacterSheet(csv);
  assert.deepEqual(errors, []);
  assert.equal(characters.length, 24);
});

test('a valid row becomes a character', () => {
  const { characters, errors } = readCharacterSheet(sheet(validRow));
  assert.deepEqual(errors, []);
  assert.equal(characters[0]?.anime, 'Solo Leveling');
  assert.equal(characters[0]?.ratings.aura, 100);
  assert.equal(characters[0]?.ratings.battleIq, 92);
});

test('every problem in a row is reported with its row number', () => {
  const { errors } = readCharacterSheet(
    sheet(validRow, 'Bad Id,Naruto,Tenten,101,-5,50.5,,52,60,58,15,my-photo.png,,'),
  );
  assert.equal(errors.length, 6);
  assert.ok(errors.every((error) => error.startsWith('Row 3 (Tenten)')));
  assert.match(errors.join('\n'), /Strength is "101"/);
  assert.match(errors.join('\n'), /Speed is "-5"/);
  assert.match(errors.join('\n'), /Durability is "50\.5"/);
  assert.match(errors.join('\n'), /Abilities is blank/);
});

test('repeated ids and repeated characters are reported', () => {
  const { errors } = readCharacterSheet(sheet(validRow, validRow));
  assert.match(errors.join('\n'), /already used in row 2/);
  assert.match(errors.join('\n'), /same character is already in row 2/);
});

test('blank rows are skipped without changing the row numbers', () => {
  const { characters, errors } = readCharacterSheet(sheet(',,,,,,,,,,,,,', validRow.replace('100', '1000')));
  assert.equal(characters.length, 1);
  assert.match(errors[0] ?? '', /^Row 3 /);
});

test('misspelled, missing and repeated columns are reported', () => {
  const { errors } = readCharacterSheet(
    'Id,Anime Name,Name ,Strength ,Speed,Durability,Speed,Ablities,Support,IQ,Battle IQ,Aura,Img Src,vid src\n',
  );
  assert.equal(errors.length, 3);
  assert.match(errors[0] ?? '', /"Speed" appears more than once/);
  assert.match(errors[1] ?? '', /Missing columns: Abilities/);
  assert.match(errors[2] ?? '', /"Ablities"/);
});

test('an extra column is ignored with a notice', () => {
  const { errors, notices } = readCharacterSheet(`${header},Notes\n${validRow},best boy`);
  assert.deepEqual(errors, []);
  assert.match(notices[0] ?? '', /"Notes"/);
});
