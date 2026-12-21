import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { resolveImage } from '../scripts/saveCharacters.ts';

const folder = await mkdtemp(join(tmpdir(), 'anime-draft-images-'));
after(() => rm(folder, { recursive: true, force: true }));

test('a picture moves from a web link to a file, and is uploaded only when it changes', async () => {
  const uploads: string[][] = [];
  const upload = async (from: string, slug: string) => {
    uploads.push([from, slug]);
    return { url: `https://example.com/v${uploads.length}/${slug}`, publicId: slug };
  };
  const resolve = (imageSource: string, image?: Awaited<ReturnType<typeof resolveImage>>) =>
    resolveImage({ slug: 'goku', imageSource }, image && { image }, upload, folder);
  const link = 'https://example.com/goku.png';
  const file = join(folder, 'goku.jpg');

  const linked = await resolve(link);
  assert.deepEqual(await resolve(link, linked), linked, 'the same link again');

  // The file replaces the picture under the same Cloudinary name, so nothing is left over.
  await writeFile(file, 'first picture');
  const local = await resolve('goku.jpg', linked);
  assert.equal(local.publicId, linked.publicId);
  assert.notEqual(local.url, linked.url, 'a new address, so no browser shows the old picture');
  assert.deepEqual(await resolve('goku.jpg', local), local, 'the same file again');

  await writeFile(file, 'second picture');
  await resolve('goku.jpg', local);
  assert.deepEqual(uploads, [[link, 'goku'], [file, 'goku'], [file, 'goku']]);
});
