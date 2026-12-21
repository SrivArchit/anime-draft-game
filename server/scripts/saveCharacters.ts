import { CharacterModel, type CharacterRecord } from '../src/persistence/characterModel.ts';
import type { SheetCharacter } from './characterSheet.ts';
import { findImage } from './imageFiles.ts';
import type { UploadImage } from './imageUploader.ts';

export type SaveReport = {
  added: string[];
  updated: string[];
  unchanged: number;
  /** In the database but no longer in the sheet. They are out of the game, but not deleted. */
  deactivated: string[];
  /** The image could not be uploaded, so the character was left as it was. */
  failed: { name: string; reason: string }[];
};

const uploadsAtOnce = 5;

/**
 * Makes the database match the sheet.
 * Pass null for uploadImage to link images directly, which is only meant for the sample.
 */
export async function saveCharacters(sheet: SheetCharacter[], uploadImage: UploadImage | null): Promise<SaveReport> {
  const records = (await CharacterModel.find().select('+ratings').lean()) as unknown as CharacterRecord[];
  const existing = new Map(records.map((record) => [record.slug, record]));
  const report: SaveReport = { added: [], updated: [], unchanged: 0, deactivated: [], failed: [] };

  const changes: CharacterRecord[] = [];
  await forEachLimited(sheet, uploadsAtOnce, async (character) => {
    const current = existing.get(character.slug);
    let image: CharacterRecord['image'];
    try {
      image = await resolveImage(character, current, uploadImage);
    } catch (error) {
      report.failed.push({ name: character.name, reason: describeError(error) });
      return;
    }

    const ratingsChanged = current !== undefined && !sameRatings(current.ratings, character.ratings);
    const isUnchanged =
      current !== undefined &&
      current.isActive &&
      !ratingsChanged &&
      current.name === character.name &&
      (current.title ?? '') === character.title &&
      current.anime === character.anime &&
      (current.isHidden ?? false) === character.isHidden &&
      current.image.url === image.url;
    if (isUnchanged) {
      report.unchanged += 1;
      return;
    }

    changes.push({
      slug: character.slug,
      name: character.name,
      title: character.title,
      anime: character.anime,
      image,
      ratings: character.ratings,
      ratingVersion: current === undefined ? 1 : current.ratingVersion + (ratingsChanged ? 1 : 0),
      isActive: true,
      isHidden: character.isHidden,
      entryEffect: current?.entryEffect ?? null,
    });
    (current === undefined ? report.added : report.updated).push(character.name);
  });

  if (changes.length > 0) {
    await CharacterModel.bulkWrite(
      changes.map((character) => ({
        updateOne: { filter: { slug: character.slug }, update: { $set: character }, upsert: true },
      })),
    );
  }

  const sheetSlugs = new Set(sheet.map(({ slug }) => slug));
  const removed = records.filter(({ slug, isActive }) => isActive && !sheetSlugs.has(slug));
  if (removed.length > 0) {
    await CharacterModel.updateMany({ slug: { $in: removed.map(({ slug }) => slug) } }, { $set: { isActive: false } });
    report.deactivated = removed.map(({ name }) => name);
  }

  return report;
}

/** Uploads an image only if it is new, or if its link or file changed. */
export async function resolveImage(
  { slug, imageSource }: Pick<SheetCharacter, 'slug' | 'imageSource'>,
  current: Pick<CharacterRecord, 'image'> | undefined,
  uploadImage: UploadImage | null,
  imagesFolder?: string,
): Promise<CharacterRecord['image']> {
  if (uploadImage === null) return { url: imageSource, publicId: null, sourceUrl: imageSource };
  const { from, sourceUrl } = await findImage(imageSource, imagesFolder);
  if (current && current.image.publicId !== null && current.image.sourceUrl === sourceUrl) return current.image;
  return { ...(await uploadImage(from, slug)), sourceUrl };
}

function sameRatings(a: Record<string, number>, b: Record<string, number>): boolean {
  const keys = Object.keys(b);
  return Object.keys(a).length === keys.length && keys.every((key) => a[key] === b[key]);
}

/** Runs the task for every item, with only a few running at the same time. */
async function forEachLimited<T>(items: T[], limit: number, task: (item: T) => Promise<void>): Promise<void> {
  const queue = items.values();
  const worker = async () => {
    for (const item of queue) await task(item);
  };
  await Promise.all(Array.from({ length: limit }, worker));
}

/** Cloudinary rejects with a plain object, not always with an Error. */
function describeError(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'message' in error) return String(error.message);
  return String(error);
}
