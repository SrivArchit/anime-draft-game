import { model, Schema } from 'mongoose';

export type Media = { url: string; publicId: string };

export type CharacterRecord = {
  slug: string;
  name: string;
  title: string;
  anime: string;
  /**
   * publicId is null when the image was linked directly instead of uploaded to Cloudinary.
   * faceCoordinates is the face position the picture was uploaded with, "x,y,width,height",
   * only for pictures where Cloudinary misses the face.
   */
  image: { url: string; publicId: string | null; sourceUrl: string; faceCoordinates?: string };
  ratings: Record<string, number>;
  ratingVersion: number;
  /** False for a character that is no longer in the sheet. No match uses it. */
  isActive: boolean;
  /** Never on the landing page. Characters saved before this existed don't have it. */
  isHidden?: boolean;
  entryEffect: { video: Media | null; sound: Media | null; durationMs: number } | null;
};

const mediaSchema = new Schema(
  { url: { type: String, required: true }, publicId: { type: String, required: true } },
  { _id: false },
);

const imageSchema = new Schema(
  {
    url: { type: String, required: true },
    publicId: { type: String, default: null },
    sourceUrl: { type: String, required: true }, // the sheet's Img Src, plus a fingerprint for a file, so unchanged images are not uploaded again
    faceCoordinates: { type: String }, // only when server/data/face-positions.json gives the picture one
  },
  { _id: false },
);

const characterSchema = new Schema(
  {
    slug: { type: String, required: true, unique: true },
    name: { type: String, required: true },
    title: { type: String, default: '' }, // shown on the card, never used for scoring
    anime: { type: String, required: true },
    image: { type: imageSchema, required: true },

    // PRIVATE. select: false leaves ratings out of every query unless the code
    // asks for them with .select('+ratings').
    ratings: { type: Map, of: { type: Number, min: 0, max: 100 }, required: true, select: false },
    ratingVersion: { type: Number, default: 1 },
    isActive: { type: Boolean, default: true },
    isHidden: { type: Boolean, default: false },

    // Future scope: an optional intro for famous characters. Nothing reads it yet.
    entryEffect: {
      type: new Schema(
        {
          video: { type: mediaSchema, default: null },
          sound: { type: mediaSchema, default: null },
          durationMs: { type: Number, min: 0, max: 4000, required: true },
        },
        { _id: false },
      ),
      default: null,
    },
  },
  { timestamps: true },
);

export const CharacterModel = model('Character', characterSchema);
