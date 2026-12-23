import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { countUsedPositions, readFacePositions } from '../scripts/facePositions.ts';
import { SetupError } from '../src/config/env.ts';

const folder = await mkdtemp(join(tmpdir(), 'anime-draft-faces-'));
after(() => rm(folder, { recursive: true, force: true }));

const sha256 = (data: string) => createHash('sha256').update(data).digest('hex');
const save = async (positions: unknown) => {
  const path = join(folder, 'face-positions.json');
  await writeFile(path, typeof positions === 'string' ? positions : JSON.stringify(positions));
  return path;
};

test('no file means no face positions', () => {
  assert.equal(readFacePositions(join(folder, 'missing.json')).size, 0);
});

test('face positions are read by fingerprint, as Cloudinary takes them', async () => {
  const path = await save([
    { file: 'yamcha.jpg', fingerprint: sha256('yamcha'), face: [143, 333, 380, 380] },
    { file: 'goku.jpg', fingerprint: sha256('goku'), face: [138, 199, 90, 90] },
  ]);
  assert.deepEqual([...readFacePositions(path)], [
    [sha256('yamcha'), '143,333,380,380'],
    [sha256('goku'), '138,199,90,90'],
  ]);
});

test('a broken face positions file stops the import', async () => {
  const fingerprint = sha256('dio');
  const broken = [
    '{ not json',
    { file: 'dio.jpg', fingerprint, face: [1, 2, 3, 4] }, // not a list
    [{ file: 'dio.jpg', fingerprint: 'dio.jpg', face: [1, 2, 3, 4] }],
    [{ file: 'dio.jpg', fingerprint, face: [1, 2, 3] }],
    [{ file: 'dio.jpg', fingerprint, face: [1, 2, 0, 4] }],
    [{ file: 'dio.jpg', fingerprint, face: [-1, 2, 3, 4] }],
    [{ file: 'dio.jpg', fingerprint, face: [1.5, 2, 3, 4] }],
    [{ file: 'dio.jpg', fingerprint, face: [1, 2, 3, 4], extra: true }],
    [
      { file: 'dio.jpg', fingerprint, face: [1, 2, 3, 4] },
      { file: 'dio-copy.jpg', fingerprint, face: [5, 6, 7, 8] },
    ],
  ];
  for (const positions of broken) {
    const path = await save(positions);
    assert.throws(() => readFacePositions(path), SetupError, JSON.stringify(positions));
  }
});

test('positions that belong to no picture in the sheet are counted, so the import can say so', async () => {
  await writeFile(join(folder, 'shanks.jpg'), 'shanks');
  await writeFile(join(folder, 'zoro.jpg'), 'zoro');
  const positions = new Map([
    [sha256('shanks'), '1,2,3,4'],
    [sha256('an old picture of zoro'), '5,6,7,8'],
  ]);
  assert.deepEqual(await countUsedPositions(['shanks.jpg', 'zoro.jpg', 'missing.jpg'], positions, folder), { used: 1, unused: 1 });
});
