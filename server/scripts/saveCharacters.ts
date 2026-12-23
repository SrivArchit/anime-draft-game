import { SetupError } from '../src/config/env.ts';
import { CharacterModel, type CharacterRecord } from '../src/persistence/characterModel.ts';
import { findIdConflicts } from './changeIds.ts';
import type { SheetCharacter } from './characterSheet.ts';
import type { FacePositions } from './facePositions.ts';
import { findImage, fingerprintOf } from './imageFiles.ts';
import type { FindUploaded, RemoveImage, UploadedImage, UploadImage } from './imageUploader.ts';

export type SaveReport = {
  added: string[];
  updated: string[];
  unchanged: number;
  /** In the database but no longer in the sheet. They are out of the game, but not deleted. */
  deactivated: string[];
  /** The image could not be uploaded, so the character was left as it was. */
  failed: { name: string; reason: string }[];
  /** Replaced pictures deleted from Cloudinary. */
  removedImages: number;
  /** Characters whose replaced picture stays online for now, because an unfinished match shows it. */
  keptImages: string[];
  /** Replaced pictures that could not be deleted, with the reason. */
  failedRemovals: string[];
  /** Pictures that an earlier, interrupted import had uploaded already, so they were not uploaded again. */
  reusedUploads: number;
};

/** Cloudinary, for a real import. */
export type ImageService = {
  upload: UploadImage;
  remove: RemoveImage;
  findUploaded: FindUploaded;
  /** The Cloudinary names of the pictures that unfinished matches show. */
  inUnfinishedMatches: ReadonlySet<string>;
};

const uploadsAtOnce = 5;

/**
 * Makes the database match the sheet.
 * Pass null for images to link images directly, which is only meant for the sample.
 */
export async function saveCharacters(
  sheet: SheetCharacter[],
  images: ImageService | null,
  facePositions: FacePositions = new Map(),
): Promise<SaveReport> {
  const records = (await CharacterModel.find().select('+ratings').lean()) as unknown as CharacterRecord[];

  // Ids are never reused. An Id that now names another character would overwrite it.
  const conflicts = findIdConflicts(records, sheet);
  if (conflicts.length > 0) {
    throw new SetupError(
      [
        `Found ${conflicts.length} Id(s) that now belong to a different character. Nothing was saved.`,
        ...conflicts.map((conflict) => `  - ${conflict}`),
      ].join('\n'),
    );
  }

  const existing = new Map(records.map((record) => [record.slug, record]));
  const report: SaveReport = {
    added: [],
    updated: [],
    unchanged: 0,
    deactivated: [],
    failed: [],
    removedImages: 0,
    keptImages: [],
    failedRemovals: [],
    reusedUploads: 0,
  };
  const changes: CharacterRecord[] = [];
  const replaced: ReplacedImage[] = [];

  // The characters are saved together at the end. If an import stops before that, the
  // pictures it uploaded are in Cloudinary under the same names the next run picks, so
  // they are found in a few requests and not uploaded again.
  const uploaded =
    images === null ? new Map<string, UploadedImage>() : await images.findUploaded(await namesToUpload(sheet, existing, { facePositions }));
  report.reusedUploads = uploaded.size;

  await forEachLimited(sheet, uploadsAtOnce, async (character) => {
    const current = existing.get(character.slug);
    let image: CharacterRecord['image'];
    try {
      image = await resolveImage(character, current, images?.upload ?? null, { uploaded, facePositions });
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
      current.image.url === image.url &&
      current.image.sourceUrl === image.sourceUrl &&
      (current.image.faceCoordinates ?? null) === (image.faceCoordinates ?? null);
    if (isUnchanged) {
      report.unchanged += 1;
      return;
    }

    const oldPublicId = current?.image.publicId ?? null;
    if (oldPublicId !== null && oldPublicId !== image.publicId) replaced.push({ name: character.name, publicId: oldPublicId });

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

  // Only now that the new pictures are saved. Deactivated characters keep theirs.
  if (images !== null && replaced.length > 0) {
    const pictureBySlug = new Map(records.map(({ slug, image }) => [slug, image.publicId]));
    for (const { slug, image } of changes) pictureBySlug.set(slug, image.publicId);
    const stillUsed = new Set([...pictureBySlug.values()].filter((publicId) => publicId !== null));
    Object.assign(report, await removeReplacedImages(replaced, stillUsed, images));
  }
  return report;
}

type ReplacedImage = { name: string; publicId: string };

/**
 * Deletes the pictures that new ones replaced. Keeps any that a character still
 * uses, and any that an unfinished match shows, which the next import deletes.
 */
export async function removeReplacedImages(
  replaced: ReplacedImage[],
  stillUsed: ReadonlySet<string>,
  { remove, inUnfinishedMatches }: Pick<ImageService, 'remove' | 'inUnfinishedMatches'>,
): Promise<Pick<SaveReport, 'removedImages' | 'keptImages' | 'failedRemovals'>> {
  const result = { removedImages: 0, keptImages: [] as string[], failedRemovals: [] as string[] };
  for (const { name, publicId } of replaced) {
    if (stillUsed.has(publicId)) continue;
    if (inUnfinishedMatches.has(publicId)) {
      result.keptImages.push(name);
      continue;
    }
    try {
      await remove(publicId);
      result.removedImages += 1;
    } catch (error) {
      result.failedRemovals.push(`${name}: ${describeError(error)}`);
    }
  }
  return result;
}

/** What happens to a character's picture: it keeps the saved one, or a new one is uploaded. */
export type ImagePlan =
  | { keep: CharacterRecord['image'] }
  | { upload: { from: string; name: string; sourceUrl: string; faceCoordinates: string | null } };

/** Where the pictures are, and their face positions. Tests pass their own. */
export type PictureOptions = { imagesFolder?: string; facePositions?: FacePositions };

/**
 * A picture counts as unchanged when its contents and its face position are, even
 * under a new file name. A new one gets a new Cloudinary name: the Id plus the start
 * of its fingerprint, and its face position if it has one. So it can never replace a
 * picture that another character, or an old Id, still uses.
 */
export async function planImage(
  { slug, imageSource }: Pick<SheetCharacter, 'slug' | 'imageSource'>,
  current: Pick<CharacterRecord, 'image'> | undefined,
  { imagesFolder, facePositions = new Map() }: PictureOptions = {},
): Promise<ImagePlan> {
  const { from, sourceUrl, fingerprint } = await findImage(imageSource, imagesFolder);
  const faceCoordinates = facePositions.get(fingerprint) ?? null;
  if (
    current &&
    current.image.publicId !== null &&
    fingerprintOf(current.image.sourceUrl) === fingerprint &&
    (current.image.faceCoordinates ?? null) === faceCoordinates
  ) {
    return { keep: { ...current.image, sourceUrl } };
  }
  // 12-34-56-78 for the face 12,34,56,78. Cloudinary names can't hold commas.
  const face = faceCoordinates === null ? '' : `-face-${faceCoordinates.replaceAll(',', '-')}`;
  return { upload: { from, name: `${slug}-${fingerprint.slice(0, 12)}${face}`, sourceUrl, faceCoordinates } };
}

/** The Cloudinary names of the pictures this import would upload. A file that can't be read is left for the import to report. */
export async function namesToUpload(
  sheet: Pick<SheetCharacter, 'slug' | 'imageSource'>[],
  existing: ReadonlyMap<string, Pick<CharacterRecord, 'image'>>,
  options: PictureOptions = {},
): Promise<string[]> {
  const names: string[] = [];
  for (const character of sheet) {
    try {
      const plan = await planImage(character, existing.get(character.slug), options);
      if ('upload' in plan) names.push(plan.upload.name);
    } catch {
      // resolveImage meets the same problem and reports it with the character's name.
    }
  }
  return names;
}

/**
 * Uploads an image only if it is new, or if its picture or face position changed, and
 * only if an earlier import didn't upload it already (`uploaded`, by Cloudinary name).
 */
export async function resolveImage(
  character: Pick<SheetCharacter, 'slug' | 'imageSource'>,
  current: Pick<CharacterRecord, 'image'> | undefined,
  uploadImage: UploadImage | null,
  { uploaded = new Map(), ...options }: PictureOptions & { uploaded?: ReadonlyMap<string, UploadedImage> } = {},
): Promise<CharacterRecord['image']> {
  const { imageSource } = character;
  if (uploadImage === null) return { url: imageSource, publicId: null, sourceUrl: imageSource };
  const plan = await planImage(character, current, options);
  if ('keep' in plan) return plan.keep;
  const { from, name, sourceUrl, faceCoordinates } = plan.upload;
  const image = uploaded.get(name) ?? (await uploadImage(from, name, faceCoordinates));
  return { ...image, sourceUrl, ...(faceCoordinates === null ? {} : { faceCoordinates }) };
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
