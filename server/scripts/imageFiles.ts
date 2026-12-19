import { createHash } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const imagesFolder = fileURLToPath(new URL('../data/images/', import.meta.url));

/** The names of the files directly in the folder. None if there is no folder. */
export function listImageFiles(folder = imagesFolder): Set<string> {
  if (!existsSync(folder)) return new Set();
  const files = readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isFile());
  return new Set(files.map(({ name }) => name));
}

export function isWebLink(text: string): boolean {
  return URL.canParse(text) && ['https:', 'http:'].includes(new URL(text).protocol);
}

/**
 * Where to upload an image from, and a text that changes when the image does. For a
 * file, that text includes its contents, because a new picture can keep the old name.
 */
export async function findImage(imageSource: string, folder = imagesFolder): Promise<{ from: string; sourceUrl: string }> {
  if (isWebLink(imageSource)) return { from: imageSource, sourceUrl: imageSource };
  const path = join(folder, imageSource);
  const contents = createHash('sha256').update(await readFile(path)).digest('hex');
  return { from: path, sourceUrl: `${imageSource}#${contents}` };
}
