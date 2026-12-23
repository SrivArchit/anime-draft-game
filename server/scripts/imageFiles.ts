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
 * Where to upload an image from, the text saved as its sourceUrl, and a fingerprint
 * that changes only when the picture does. For a file, the fingerprint comes from its
 * contents, because a new picture can keep the old name and an old one can get a new
 * name. For a link, it comes from the link.
 */
export async function findImage(
  imageSource: string,
  folder = imagesFolder,
): Promise<{ from: string; sourceUrl: string; fingerprint: string }> {
  if (isWebLink(imageSource)) return { from: imageSource, sourceUrl: imageSource, fingerprint: sha256(imageSource) };
  const path = join(folder, imageSource);
  const contents = sha256(await readFile(path));
  return { from: path, sourceUrl: `${imageSource}#${contents}`, fingerprint: contents };
}

/** The fingerprint of a saved sourceUrl, the same one findImage gives. */
export const fingerprintOf = (sourceUrl: string): string => /#([0-9a-f]{64})$/.exec(sourceUrl)?.[1] ?? sha256(sourceUrl);

const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
