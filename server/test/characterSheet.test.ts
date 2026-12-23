import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readCharacterSheet as readSheet } from '../scripts/characterSheet.ts';
import { findImage, fingerprintOf, listImageFiles } from '../scripts/imageFiles.ts';

const header = 'Id,Anime Name,Name,Title,Strength,Speed,Durability,Combat Skills,Abilities,Support,Trash Bin,IQ,Battle IQ,Aura,Img Src,Vid Src,Sound Src';
const readCharacterSheet = (csv: string, ...imageFiles: string[]) => readSheet(csv, new Set(imageFiles));
const sheet = (...rows: string[]) => [header, ...rows].join('\n');
const validRow = 'solo-leveling-sung-jinwoo,Solo Leveling,Sung Jinwoo,Shadow Monarch,95,96,92,94,96,78,12,82,92,100,https://example.com/a.png,,';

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
  assert.equal(characters[0]?.ratings.trashBin, 12);
  assert.equal(characters[0]?.title, 'Shadow Monarch');
});

test('every problem in a row is reported with its row number', () => {
  const { errors } = readCharacterSheet(
    sheet(validRow, 'Bad Id,Naruto,Tenten,,101,-5,50.5,66,,52,40,60,58,15,my-photo.png,,'),
  );
  assert.equal(errors.length, 6);
  assert.ok(errors.every((error) => error.startsWith('Row 3 (Tenten)')));
  assert.match(errors.join('\n'), /Strength is "101"/);
  assert.match(errors.join('\n'), /Speed is "-5"/);
  assert.match(errors.join('\n'), /Durability is "50\.5"/);
  assert.match(errors.join('\n'), /Abilities is blank/);
});

test("a straight apostrophe in a text that players see becomes a curly one", () => {
  const row = validRow.replace('Sung Jinwoo', "Jin'woo").replace('Shadow Monarch', "The Monarch's Shadow");
  const { characters, errors } = readCharacterSheet(sheet(row));
  assert.deepEqual(errors, []);
  assert.equal(characters[0]?.name, 'Jin’woo');
  assert.equal(characters[0]?.title, 'The Monarch’s Shadow');
  // The same name with the other apostrophe is still the same character.
  const second = row.replace('solo-leveling-sung-jinwoo', 'another-id').replace("Jin'woo", 'Jin’woo');
  assert.match(readCharacterSheet(sheet(row, second)).errors.join(), /already in row 2/);
});

test('a character without a title is fine', () => {
  const { characters, errors } = readCharacterSheet(sheet(validRow.replace('Shadow Monarch', '')));
  assert.deepEqual(errors, []);
  assert.equal(characters[0]?.title, '');
});

test('the Hidden column is optional, and takes yes, no or nothing', () => {
  assert.equal(readCharacterSheet(sheet(validRow)).characters[0]?.isHidden, false);

  const withHidden = (value: string) => readCharacterSheet(`${header},Hidden\n${validRow},${value}`);
  for (const [value, isHidden] of [['yes', true], ['Yes', true], ['no', false], ['', false]] as const) {
    const { characters, errors, notices } = withHidden(value);
    assert.deepEqual(errors, []);
    assert.equal(characters[0]?.isHidden, isHidden);
    assert.deepEqual(notices, isHidden ? ['Hidden from the landing page: Sung Jinwoo. Matches still use them.'] : []);
  }
  assert.deepEqual(withHidden('true').errors, ['Row 2 (Sung Jinwoo): Hidden is "true", but it must be yes, no or blank.']);
});

test('repeated ids and repeated characters are reported', () => {
  const { errors } = readCharacterSheet(sheet(validRow, validRow));
  assert.match(errors.join('\n'), /already used in row 2/);
  assert.match(errors.join('\n'), /same character is already in row 2/);
});

test('blank rows are skipped without changing the row numbers', () => {
  const { characters, errors } = readCharacterSheet(sheet(',,,,,,,,,,,,,,,,', validRow.replace('100', '1000')));
  assert.equal(characters.length, 1);
  assert.match(errors[0] ?? '', /^Row 3 /);
});

test('misspelled, missing and repeated columns are reported', () => {
  const { errors } = readCharacterSheet(
    'Id,Anime Name,Name ,Title,Strength ,Speed,Durability,Combat Skills,Speed,Ablities,Support,Trash Bin,IQ,Battle IQ,Aura,Img Src,vid src\n',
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

test('Img Src can be a link or the name of a file that exists', () => {
  const withImage = (image: string) => sheet(validRow, `a-b,Bleach,Kisuke Urahara,,1,2,3,4,5,6,7,8,9,10,${image},,`);
  const { characters, errors } = readCharacterSheet(withImage('kisuke-urahara.jpg'), 'kisuke-urahara.jpg');
  assert.deepEqual(errors, []);
  assert.deepEqual(characters.map(({ imageSource }) => imageSource), ['https://example.com/a.png', 'kisuke-urahara.jpg']);

  for (const wrong of ['kisuke-urahara.png', 'Kisuke-Urahara.jpg', '../kisuke-urahara.jpg']) {
    const { errors } = readCharacterSheet(withImage(wrong), 'kisuke-urahara.jpg');
    assert.equal(errors.length, 1);
    assert.ok(errors[0]!.startsWith(`Row 3 (Kisuke Urahara): Img Src "${wrong}" is not a file in server/data/images.`), errors[0]);
  }
  assert.deepEqual(readCharacterSheet(withImage('')).errors, ['Row 3 (Kisuke Urahara): Img Src is blank.']);
});

test('a picture file counts as changed when its contents change, not only its name', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'anime-draft-images-'));
  t.after(() => rmSync(folder, { recursive: true }));
  const path = join(folder, 'a.jpg');
  writeFileSync(path, 'first');
  mkdirSync(join(folder, 'old'));
  assert.deepEqual([...listImageFiles(folder)], ['a.jpg']);
  assert.equal(listImageFiles(join(folder, 'missing')).size, 0);

  const first = await findImage('a.jpg', folder);
  assert.equal(first.from, path);
  assert.deepEqual(await findImage('a.jpg', folder), first);
  writeFileSync(path, 'second');
  const second = await findImage('a.jpg', folder);
  assert.notEqual(second.sourceUrl, first.sourceUrl);
  assert.notEqual(second.fingerprint, first.fingerprint);

  // A new name with the same contents keeps the fingerprint, and so the uploaded picture.
  writeFileSync(join(folder, 'b.jpg'), 'second');
  assert.equal((await findImage('b.jpg', folder)).fingerprint, second.fingerprint);
  assert.equal(fingerprintOf(second.sourceUrl), second.fingerprint);

  const link = 'https://example.com/a.png';
  const linked = await findImage(link, folder);
  assert.deepEqual({ from: linked.from, sourceUrl: linked.sourceUrl }, { from: link, sourceUrl: link });
  assert.equal(fingerprintOf(link), linked.fingerprint);
});
