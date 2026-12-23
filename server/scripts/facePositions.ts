import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { SetupError } from '../src/config/env.ts';
import { findImage } from './imageFiles.ts';

/**
 * Where Cloudinary should centre the two crops of a picture in which it misses the
 * face, or finds the wrong one. Each position is read by eye off the original file.
 * Git ignores this file, like the pictures it belongs to.
 */
export const facePositionsFile = fileURLToPath(new URL('../data/face-positions.json', import.meta.url));

/**
 * By the picture's fingerprint: the face as Cloudinary takes it, "x,y,width,height"
 * in pixels of the original. A replaced picture has another fingerprint, so it never
 * gets the old picture's position.
 */
export type FacePositions = ReadonlyMap<string, string>;

const positionSchema = z.strictObject({
  /** Only for people reading the file. The fingerprint decides which picture it belongs to. */
  file: z.string().min(1),
  fingerprint: z.string().regex(/^[0-9a-f]{64}$/, 'must be the 64-character fingerprint of the file'),
  /** Left, top, width and height of the face, in pixels of the original picture. */
  face: z.tuple([z.int().min(0), z.int().min(0), z.int().min(1), z.int().min(1)]),
});

export function readFacePositions(path = facePositionsFile): FacePositions {
  if (!existsSync(path)) return new Map();
  let json: unknown;
  try {
    json = JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    throw new SetupError('server/data/face-positions.json is not valid JSON. Nothing was saved.');
  }
  const result = z.array(positionSchema).safeParse(json);
  if (!result.success) {
    throw new SetupError(`server/data/face-positions.json has a problem. Nothing was saved.\n${z.prettifyError(result.error)}`);
  }
  const positions = new Map<string, string>();
  for (const { file, fingerprint, face } of result.data) {
    if (positions.has(fingerprint)) throw new SetupError(`server/data/face-positions.json lists the picture ${file} twice. Nothing was saved.`);
    positions.set(fingerprint, face.join(','));
  }
  return positions;
}

/** How many positions belong to a picture in the sheet. The others belong to pictures that were replaced or removed. */
export async function countUsedPositions(
  imageSources: string[],
  positions: FacePositions,
  imagesFolder?: string,
): Promise<{ used: number; unused: number }> {
  const fingerprints = new Set<string>();
  for (const imageSource of imageSources) {
    try {
      fingerprints.add((await findImage(imageSource, imagesFolder)).fingerprint);
    } catch {
      // A missing file is reported by the import itself, with the character's name.
    }
  }
  const used = [...positions.keys()].filter((fingerprint) => fingerprints.has(fingerprint)).length;
  return { used, unused: positions.size - used };
}
