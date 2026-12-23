import { v2 as cloudinary } from 'cloudinary';

export type UploadedImage = { url: string; publicId: string };
/**
 * `name` is the picture's Cloudinary name, without the folder. `face` is where the face
 * is, "x,y,width,height", for a picture in which Cloudinary misses it. Otherwise null.
 */
export type UploadImage = (from: string, name: string, face: string | null) => Promise<UploadedImage>;
export type RemoveImage = (publicId: string) => Promise<void>;
/** The pictures already in Cloudinary under these names, by name. */
export type FindUploaded = (names: string[]) => Promise<ReadonlyMap<string, UploadedImage>>;

const folder = 'anime-draft/characters/';
/** The most names Cloudinary looks up in one request. */
const namesPerLookup = 100;

/**
 * The Cloudinary name in a saved picture link, or null for any other text.
 * .../image/upload/c_limit,w_480/f_auto,q_auto/v17/anime-draft/characters/1 gives anime-draft/characters/1.
 */
export function publicIdOfUrl(text: string): string | null {
  const match = /^https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/(?:[^/]+\/)*?v\d+\/(.+?)(?:\.[a-z0-9]{2,5})?$/.exec(text);
  return match?.[1] ?? null;
}

/**
 * Copies images to Cloudinary, from a web link or a file on this computer, and
 * returns a small, web-friendly link for each one. Also finds pictures that an
 * earlier import uploaded, and deletes replaced ones.
 */
export function createCloudinary(cloudinaryUrl: string): { upload: UploadImage; remove: RemoveImage; findUploaded: FindUploaded } {
  const { hostname, username, password } = new URL(cloudinaryUrl);
  cloudinary.config({
    cloud_name: hostname,
    api_key: decodeURIComponent(username),
    api_secret: decodeURIComponent(password),
    secure: true,
  });

  // At most 480 px wide, in the best format and quality for each browser.
  const linkTo = (publicId: string, version: number): UploadedImage => ({
    url: cloudinary.url(publicId, {
      version,
      transformation: [{ width: 480, crop: 'limit' }, { quality: 'auto', fetch_format: 'auto' }],
      analytics: false,
    }),
    publicId,
  });

  return {
    upload: async (from, name, face) => {
      const uploaded = await cloudinary.uploader.upload(from, {
        public_id: `${folder}${name}`,
        // Each name includes the picture's fingerprint and face position, so a name that
        // exists already holds this same picture. Never replace it: another character may use it.
        overwrite: false,
        // Both crops in pictureUrl.ts then centre on this face instead of the one Cloudinary finds.
        ...(face === null ? {} : { face_coordinates: face }),
      });
      return linkTo(uploaded.public_id, uploaded.version);
    },
    remove: async (publicId) => {
      // "not found" is fine too: the picture is gone either way.
      const { result } = await cloudinary.uploader.destroy(publicId, { invalidate: true });
      if (result !== 'ok' && result !== 'not found') throw new Error(`Cloudinary answered "${result}".`);
    },
    findUploaded: async (names) => {
      const found = new Map<string, UploadedImage>();
      for (let start = 0; start < names.length; start += namesPerLookup) {
        const publicIds = names.slice(start, start + namesPerLookup).map((name) => `${folder}${name}`);
        const { resources } = await cloudinary.api.resources_by_ids(publicIds, { max_results: namesPerLookup });
        for (const { public_id, version } of resources) found.set(public_id.slice(folder.length), linkTo(public_id, version));
      }
      return found;
    },
  };
}
