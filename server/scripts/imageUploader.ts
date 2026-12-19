import { v2 as cloudinary } from 'cloudinary';

export type UploadedImage = { url: string; publicId: string };
export type UploadImage = (from: string, slug: string) => Promise<UploadedImage>;

/** Copies images to Cloudinary, from a web link or a file on this computer, and returns a small, web-friendly link for each one. */
export function createImageUploader(cloudinaryUrl: string): UploadImage {
  const { hostname, username, password } = new URL(cloudinaryUrl);
  cloudinary.config({
    cloud_name: hostname,
    api_key: decodeURIComponent(username),
    api_secret: decodeURIComponent(password),
    secure: true,
  });

  return async (from, slug) => {
    const uploaded = await cloudinary.uploader.upload(from, {
      public_id: `anime-draft/characters/${slug}`,
      overwrite: true,
      invalidate: true,
    });

    // At most 480 px wide, in the best format and quality for each browser.
    const url = cloudinary.url(uploaded.public_id, {
      version: uploaded.version,
      transformation: [{ width: 480, crop: 'limit' }, { quality: 'auto', fetch_format: 'auto' }],
      analytics: false,
    });
    return { url, publicId: uploaded.public_id };
  };
}
