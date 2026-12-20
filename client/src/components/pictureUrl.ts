/**
 * How Cloudinary cuts a picture, for the whole app. g_face puts the largest face in
 * the middle. Only these two, because Cloudinary makes and counts each crop of each
 * picture.
 */
const crops = {
  /** 3:4, as much of the picture as fits. For the large character card. */
  card: 'c_fill,g_face,w_480,h_640',
  /** Square and zoomed in on the face. For everything small, even if it is tall and narrow. */
  face: 'c_thumb,g_face,z_0.7,w_400,h_400',
};

export type PictureShape = keyof typeof crops;

/** The saved link has its own size, before the version: .../upload/c_limit,w_480/f_auto,q_auto/v17/name */
const cloudinaryLink = /^(https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/)(?:[^/]+\/)*?(v\d+\/.+)$/;

/** Replaces the size in a saved Cloudinary link. Other links stay as they are, such as the sample pictures. */
export const pictureUrl = (imageUrl: string, shape: PictureShape): string =>
  imageUrl.replace(cloudinaryLink, `$1${crops[shape]}/f_auto,q_auto/$2`);

/** "Bertholdt Hoover (Colossal Titan)" gives BH. */
export function initialsOf(name: string): string {
  const words = name.replace(/\(.*?\)/g, ' ').split(/\s+/);
  const letters = words.map((word) => /[\p{L}\p{N}]/u.exec(word)?.[0] ?? '').filter(Boolean);
  const [first = '', ...rest] = letters;
  return (first + (rest.at(-1) ?? '')).toUpperCase();
}
