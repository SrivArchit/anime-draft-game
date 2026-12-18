/**
 * How Cloudinary cuts a picture, for the whole app. To compare, try g_face (the
 * largest face), g_auto (what it finds interesting) and g_north (the top).
 */
const crop = 'c_fill,g_face';

/** Only these two sizes, because Cloudinary makes and counts each size of each picture. */
const sizes = {
  /** 3:4, for cards. */
  card: 'w_480,h_640',
  /** Square, for the small cells. */
  cell: 'w_160,h_160',
};

export type PictureShape = keyof typeof sizes;

/** The saved link has its own size, before the version: .../upload/c_limit,w_480/f_auto,q_auto/v17/name */
const cloudinaryLink = /^(https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/)(?:[^/]+\/)*?(v\d+\/.+)$/;

/** Replaces the size in a saved Cloudinary link. Other links stay as they are, such as the sample pictures. */
export const pictureUrl = (imageUrl: string, shape: PictureShape): string =>
  imageUrl.replace(cloudinaryLink, `$1${crop},${sizes[shape]}/f_auto,q_auto/$2`);

/** "Bertholdt Hoover (Colossal Titan)" gives BH. */
export function initialsOf(name: string): string {
  const words = name.replace(/\(.*?\)/g, ' ').split(/\s+/);
  const letters = words.map((word) => /[\p{L}\p{N}]/u.exec(word)?.[0] ?? '').filter(Boolean);
  const [first = '', ...rest] = letters;
  return (first + (rest.at(-1) ?? '')).toUpperCase();
}
