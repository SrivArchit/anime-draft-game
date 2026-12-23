import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import mongoose from 'mongoose';
import {
  applyIdChange,
  findIdConflicts,
  planIdChange,
  type CharacterTable,
  type Identity,
  type StoredDocument,
} from '../scripts/changeIds.ts';
import { checkBackup, readBackup, restoreBackup, writeBackup } from '../scripts/characterTable.ts';

const folder = mkdtempSync(join(tmpdir(), 'anime-draft-backups-'));
after(() => rmSync(folder, { recursive: true, force: true }));

/** A saved character with everything a real one has, so a test sees if anything else changes. */
const stored = (slug: string, anime: string, name: string): StoredDocument => ({
  _id: new mongoose.Types.ObjectId(),
  slug,
  name,
  anime,
  title: '',
  ratings: { speed: Number(slug) % 101 },
  ratingVersion: 2,
  isActive: true,
  isHidden: slug === '2',
  image: { url: `https://example.com/${slug}.jpg`, publicId: `anime-draft/characters/${slug}`, sourceUrl: `${slug}.jpg#abc` },
  createdAt: new Date('2026-12-01T10:00:00Z'),
});
const row = (slug: string, anime: string, name: string): Identity => ({ slug, anime, name });

/**
 * Does what MongoDB does: one Id per character, and a transaction that keeps all
 * of its writes or none. `failOnWrite` makes that write fail, counting from 1.
 */
function makeFakeTable(documents: StoredDocument[], { failOnWrite = 0 } = {}) {
  // Shallow copies keep MongoDB's types, such as ObjectId. Only the top-level Id ever changes.
  const copy = (list: StoredDocument[]) => list.map((document) => ({ ...document }));
  let saved = copy(documents);
  let writes = 0;
  const write = () => {
    writes += 1;
    if (writes === failOnWrite) throw new Error('planned failure');
  };
  const table: CharacterTable = {
    readAll: async () => copy(saved),
    inTransaction: async (work) => {
      let draft = copy(saved);
      await work({
        changeIds: async (changes) => {
          for (const { from, to } of changes) {
            write();
            const document = draft.find(({ slug }) => slug === from);
            if (!document) throw new Error(`no character with Id ${from}`);
            if (draft.some(({ slug }) => slug === to)) throw new Error(`duplicate key: Id ${to}`);
            document.slug = to;
          }
        },
        replaceAll: async (replacements) => {
          draft = [];
          for (const document of replacements) {
            write();
            if (draft.some(({ slug }) => slug === document.slug)) throw new Error(`duplicate key: Id ${document.slug}`);
            draft.push({ ...document });
          }
        },
      });
      saved = draft; // only when every write worked
    },
  };
  return { table, current: () => saved };
}

/** The real December 2026 case, shortened: the new Ids overlap the old ones. */
const oldCharacters = [
  stored('1', 'Dragon Ball', 'Frieza'),
  stored('2', 'Dragon Ball', 'Goku'),
  stored('3', 'Naruto', 'Naruto Uzumaki'),
  stored('4', 'One Piece', "Monkey D. Luffy"),
  stored('5', 'JoJo’s Bizarre Adventure', 'Dio Brando'),
];
const newSheet = [
  row('1', 'Akame ga Kill!', 'Akame'), // a new character takes Frieza's old Id
  row('2', 'Naruto', 'Naruto Uzumaki'), // Goku and Naruto swap 2 and 3
  row('3', 'Dragon Ball', 'Goku'),
  row('4', 'One Piece', 'Monkey D. Luffy'), // keeps its Id
  row('5', 'Akame ga Kill!', 'Esdeath'),
  row('6', "JoJo's Bizarre Adventure", 'Dio  Brando'), // straight apostrophe and a double space
  row('91', 'dragon ball', 'frieza'),
];

test('characters match by anime + name, whatever the apostrophes, capitals and spaces', () => {
  const plan = planIdChange(oldCharacters, newSheet);
  assert.deepEqual(plan.errors, []);
  assert.deepEqual(
    plan.matched.map(({ from, to }) => `${from}→${to}`),
    ['1→91', '2→3', '3→2', '4→4', '5→6'],
  );
  assert.deepEqual(plan.moves.map(({ from }) => from), ['1', '2', '3', '5'], 'Luffy keeps his Id');
  assert.deepEqual(plan.newCharacters.map(({ name }) => name), ['Akame', 'Esdeath']);
});

test('overlapping Ids all change together, and nothing else about a character changes', async () => {
  const { table, current } = makeFakeTable(oldCharacters);
  await applyIdChange(planIdChange(oldCharacters, newSheet).moves, table);
  const byName = new Map(current().map((document) => [document.name, document]));
  assert.deepEqual(
    current().map(({ slug, name }) => `${slug} ${name}`),
    ['91 Frieza', '3 Goku', '2 Naruto Uzumaki', '4 Monkey D. Luffy', '6 Dio Brando'],
  );
  for (const original of oldCharacters) {
    assert.deepEqual({ ...byName.get(original.name), slug: original.slug }, original, `${original.name} changed only its Id`);
  }
});

test('a circle of Ids works too: 1 → 2 → 3 → 1', async () => {
  const circle = [stored('1', 'A', 'One'), stored('2', 'A', 'Two'), stored('3', 'A', 'Three')];
  const sheet = [row('2', 'A', 'One'), row('3', 'A', 'Two'), row('1', 'A', 'Three')];
  const { table, current } = makeFakeTable(circle);
  await applyIdChange(planIdChange(circle, sheet).moves, table);
  assert.deepEqual(current().map(({ slug, name }) => `${slug} ${name}`), ['2 One', '3 Two', '1 Three']);
});

test('running it again sees that the Ids are already changed and carries on', async () => {
  const { table, current } = makeFakeTable(oldCharacters);
  await applyIdChange(planIdChange(oldCharacters, newSheet).moves, table);
  const changed = current();

  const again = planIdChange(await table.readAll(), newSheet);
  assert.deepEqual(again.errors, []);
  assert.deepEqual(again.moves, []);
  assert.equal(again.matched.length, 5);
  await applyIdChange(again.moves, table);
  assert.deepEqual(current(), changed);
  assert.deepEqual(findIdConflicts(changed, newSheet), [], 'the normal import accepts it');
});

test('a character with no match or with two matches stops everything', () => {
  const missing = planIdChange(oldCharacters, newSheet.filter(({ name }) => name !== 'Goku'));
  assert.deepEqual(missing.errors, ['Dragon Ball / Goku (Id 2) matches no row in the sheet.']);
  assert.deepEqual(missing.moves, [], 'not even the others move');

  const twice = planIdChange(oldCharacters, [...newSheet, row('7', 'Dragon Ball', 'GOKU')]);
  assert.deepEqual(twice.errors, ['Dragon Ball / Goku (Id 2) matches 2 rows: Ids 3, 7.']);
  assert.deepEqual(twice.moves, []);

  const duplicate = [...oldCharacters, stored('8', 'Dragon Ball', 'goku')];
  assert.match(planIdChange(duplicate, newSheet).errors.join(), /Id 8\) and Id 2 both match the row with Id 3/);
});

test('a failure halfway leaves every Id as it was', async () => {
  const moves = planIdChange(oldCharacters, newSheet).moves;
  // In the first round of temporary Ids, and in the second round of final ones.
  for (const failOnWrite of [2, moves.length + 3]) {
    const { table, current } = makeFakeTable(oldCharacters, { failOnWrite });
    await assert.rejects(applyIdChange(moves, table), /planned failure/);
    assert.deepEqual(current(), oldCharacters, `failing on write ${failOnWrite}`);
  }
});

test('the normal import refuses an Id that now names another character', () => {
  assert.deepEqual(findIdConflicts(oldCharacters, newSheet), [
    'Id 1 is Dragon Ball / Frieza in the database, but Akame ga Kill! / Akame in the sheet.',
    'Id 2 is Dragon Ball / Goku in the database, but Naruto / Naruto Uzumaki in the sheet.',
    'Id 3 is Naruto / Naruto Uzumaki in the database, but Dragon Ball / Goku in the sheet.',
    'Id 5 is JoJo’s Bizarre Adventure / Dio Brando in the database, but Akame ga Kill! / Esdeath in the sheet.',
  ]);
  const sameCharacters = oldCharacters.map(({ slug, anime, name }) => row(slug, anime.replace('’', "'"), name.toUpperCase()));
  assert.deepEqual(findIdConflicts(oldCharacters, sameCharacters), [], 'a different apostrophe or capitals is no conflict');
});

test('a backup restores every character exactly, MongoDB types included', async () => {
  const name = writeBackup(oldCharacters, new Date('2026-12-23T10:00:00.123Z'), folder);
  assert.equal(name, 'characters-2026-12-23T10-00-00-123Z.json');
  assert.throws(() => writeBackup(oldCharacters, new Date('2026-12-23T10:00:00.123Z'), folder), /EEXIST/, 'never overwrites one');

  const restored = readBackup(name, folder);
  assert.deepEqual(restored, oldCharacters);
  assert.ok(restored[0]?._id instanceof mongoose.Types.ObjectId && restored[0].createdAt instanceof Date);

  const { table, current } = makeFakeTable(oldCharacters);
  await applyIdChange(planIdChange(oldCharacters, newSheet).moves, table);
  await restoreBackup(restored, table);
  assert.deepEqual(current(), oldCharacters);
});

test('a restore that fails halfway changes nothing, and a wrong file is refused', async () => {
  const { table, current } = makeFakeTable(oldCharacters.slice(0, 2), { failOnWrite: 3 });
  await assert.rejects(restoreBackup(oldCharacters, table), /planned failure/);
  assert.deepEqual(current(), oldCharacters.slice(0, 2));

  writeFileSync(join(folder, 'not-a-backup.json'), '[{"name":"Goku"}]');
  assert.throws(() => readBackup('not-a-backup.json', folder), /not a character backup/);
});

test('characters already out of the game are left alone, but none may hold a new Id', async () => {
  // The old sample: out of the game, with text Ids, and some share a name with a new row.
  const sample = { ...stored('naruto-naruto-uzumaki', 'Naruto', 'Naruto Uzumaki'), isActive: false };
  const withSample = [...oldCharacters, sample];
  const plan = planIdChange(withSample, newSheet);
  assert.deepEqual(plan.errors, []);
  assert.deepEqual(plan.matched.map(({ from, to }) => `${from}→${to}`), ['1→91', '2→3', '3→2', '4→4', '5→6']);
  assert.deepEqual(plan.leftAlone.map(({ slug }) => slug), ['naruto-naruto-uzumaki']);

  const { table, current } = makeFakeTable(withSample);
  await applyIdChange(plan.moves, table);
  assert.deepEqual(current().at(-1), sample, 'unchanged and still out of the game');
  assert.deepEqual(planIdChange(current(), newSheet).moves, [], 'a second run still sees the change as done');

  const holder = { ...stored('91', 'Bleach', 'Old Character'), isActive: false };
  assert.deepEqual(planIdChange([...oldCharacters, holder], newSheet).errors, [
    'Dragon Ball / Frieza would get Id 91, which Bleach / Old Character still holds, out of the game.',
  ]);
});

test('a new backup is read back and must match the database exactly', () => {
  const withSample = [...oldCharacters, { ...stored('naruto-tenten', 'Naruto', 'Tenten'), isActive: false }];
  const name = writeBackup(withSample, new Date('2026-12-23T11:00:00Z'), folder);
  assert.deepEqual(checkBackup(name, withSample, folder), { active: 5, inactive: 1 });

  const changedSince = withSample.map((document) => (document.slug === '3' ? { ...document, ratingVersion: 3 } : document));
  assert.throws(() => checkBackup(name, changedSince, folder), /doesn't match the database/);
  assert.throws(() => checkBackup(name, withSample.slice(1), folder), /doesn't match the database/);
});
