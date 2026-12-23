import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { publicIdOfUrl } from '../scripts/imageUploader.ts';
import { namesToUpload, removeReplacedImages, resolveImage } from '../scripts/saveCharacters.ts';

const folder = await mkdtemp(join(tmpdir(), 'anime-draft-images-'));
after(() => rm(folder, { recursive: true, force: true }));

/** The start of a fingerprint, as in a Cloudinary name. */
const short = (data: string) => createHash('sha256').update(data).digest('hex').slice(0, 12);

function makeUploader() {
  const uploads: string[][] = [];
  const upload = async (from: string, name: string) => {
    uploads.push([from, name]);
    return { url: `https://example.com/v${uploads.length}/${name}`, publicId: name };
  };
  return { upload, uploads };
}

test('a picture moves from a web link to a file, and is uploaded only when it changes', async () => {
  const { upload, uploads } = makeUploader();
  const resolve = (imageSource: string, image?: Awaited<ReturnType<typeof resolveImage>>) =>
    resolveImage({ slug: 'goku', imageSource }, image && { image }, upload, folder);
  const link = 'https://example.com/goku.png';
  const file = join(folder, 'goku.jpg');

  const linked = await resolve(link);
  assert.deepEqual(await resolve(link, linked), linked, 'the same link again');

  // Each new picture gets its own Cloudinary name, so it never replaces one that is still in use.
  await writeFile(file, 'first picture');
  const local = await resolve('goku.jpg', linked);
  assert.notEqual(local.publicId, linked.publicId);
  assert.deepEqual(await resolve('goku.jpg', local), local, 'the same file again');

  await writeFile(file, 'second picture');
  await resolve('goku.jpg', local);
  assert.deepEqual(uploads, [
    [link, `goku-${short(link)}`],
    [file, `goku-${short('first picture')}`],
    [file, `goku-${short('second picture')}`],
  ]);
});

test('a renamed picture with the same contents is not uploaded again, and its new name is saved', async () => {
  const { upload, uploads } = makeUploader();
  await writeFile(join(folder, 'Frieza.jpg'), 'frieza');
  await writeFile(join(folder, 'frieza.jpg'), 'frieza');
  const before = await resolveImage({ slug: '1', imageSource: 'Frieza.jpg' }, undefined, upload, folder);

  // The Id changed too, from 1 to 91. The picture keeps its old Cloudinary name.
  const after = await resolveImage({ slug: '91', imageSource: 'frieza.jpg' }, { image: before }, upload, folder);
  assert.equal(uploads.length, 1);
  assert.equal(after.publicId, before.publicId);
  assert.equal(after.url, before.url);
  assert.match(after.sourceUrl, /^frieza\.jpg#[0-9a-f]{64}$/);
});

test('two characters with the same Id and picture text can never share a Cloudinary name by accident', async () => {
  const { upload, uploads } = makeUploader();
  await writeFile(join(folder, 'akame.jpg'), 'akame');
  // Frieza's old picture is anime-draft/characters/1, with no fingerprint. Akame now has Id 1.
  await resolveImage({ slug: '1', imageSource: 'akame.jpg' }, undefined, upload, folder);
  assert.deepEqual(uploads.map(([, name]) => name), [`1-${short('akame')}`]);
});

test('replaced pictures are deleted, unless a character or an unfinished match still uses them', async () => {
  const removed: string[] = [];
  const result = await removeReplacedImages(
    [
      { name: 'Goku', publicId: 'old-goku' },
      { name: 'Vegeta', publicId: 'shared' },
      { name: 'Frieza', publicId: 'old-frieza' },
      { name: 'Cell', publicId: 'old-cell' },
    ],
    new Set(['shared']),
    {
      inUnfinishedMatches: new Set(['old-frieza']),
      remove: async (publicId) => {
        if (publicId === 'old-cell') throw { message: 'Cloudinary is down' }; // Cloudinary rejects with plain objects
        removed.push(publicId);
      },
    },
  );
  assert.deepEqual(removed, ['old-goku']);
  assert.deepEqual(result, { removedImages: 1, keptImages: ['Frieza'], failedRemovals: ['Cell: Cloudinary is down'] });
});

test('the Cloudinary name is read from a saved picture link', () => {
  const base = 'https://res.cloudinary.com/demo/image/upload';
  assert.equal(publicIdOfUrl(`${base}/c_limit,w_480/f_auto,q_auto/v17/anime-draft/characters/1`), 'anime-draft/characters/1');
  assert.equal(publicIdOfUrl(`${base}/v17/anime-draft/characters/91-0a1b2c3d4e5f.jpg`), 'anime-draft/characters/91-0a1b2c3d4e5f');
  assert.equal(publicIdOfUrl('https://example.com/goku.png'), null);
  assert.equal(publicIdOfUrl('Goku'), null);
});

test('after an interrupted import, a second run finds the uploaded pictures and does not upload them again', async () => {
  await writeFile(join(folder, 'esdeath.jpg'), 'esdeath');
  await writeFile(join(folder, 'tatsumi.jpg'), 'tatsumi');
  await writeFile(join(folder, 'frieza-new-name.jpg'), 'frieza');
  const sheet = [
    { slug: '5', imageSource: 'esdeath.jpg' },
    { slug: '6', imageSource: 'tatsumi.jpg' },
    { slug: '91', imageSource: 'frieza-new-name.jpg' },
    { slug: '7', imageSource: 'missing.jpg' },
  ];
  // Frieza's picture is saved already, with the same contents under its old file name.
  const frieza = { url: 'https://example.com/v1/1', publicId: 'anime-draft/characters/1', sourceUrl: `Frieza.jpg#${createHash('sha256').update('frieza').digest('hex')}` };
  const names = await namesToUpload(sheet, new Map([['91', { image: frieza }]]), folder);
  assert.deepEqual(names, [`5-${short('esdeath')}`, `6-${short('tatsumi')}`], 'not Frieza, and the missing file is left for the import to report');

  // The first run uploaded Esdeath, then stopped before saving. The second run finds her in Cloudinary.
  const { upload, uploads } = makeUploader();
  const found = new Map([[`5-${short('esdeath')}`, { url: 'https://example.com/v9/esdeath', publicId: `anime-draft/characters/5-${short('esdeath')}` }]]);
  const esdeath = await resolveImage(sheet[0]!, undefined, upload, folder, found);
  const tatsumi = await resolveImage(sheet[1]!, undefined, upload, folder, found);
  assert.deepEqual(uploads.map(([, name]) => name), [`6-${short('tatsumi')}`], 'only Tatsumi is uploaded');
  assert.equal(esdeath.url, 'https://example.com/v9/esdeath');
  assert.match(esdeath.sourceUrl, /^esdeath\.jpg#/);
  assert.equal(tatsumi.publicId, `6-${short('tatsumi')}`);
});
