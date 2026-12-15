import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const envFile = fileURLToPath(new URL('../../../.env', import.meta.url));
if (existsSync(envFile)) process.loadEnvFile(envFile);

const mongoUri = z
  .string({ error: 'is missing' })
  .regex(/^mongodb(\+srv)?:\/\//, 'must start with mongodb:// or mongodb+srv://')
  .refine((uri) => !uri.includes('USER:PASSWORD'), 'still has the example values from .env.example');

const cloudinaryUrl = z
  .string({ error: 'is missing' })
  .regex(/^cloudinary:\/\/[^:]+:[^@]+@.+$/, 'must look like cloudinary://API_KEY:API_SECRET@CLOUD_NAME')
  .refine((url) => !url.includes('API_KEY:API_SECRET'), 'still has the example values from .env.example');

const port = z.coerce.number().int().min(1).max(65535).default(4000);

// Each setting is read only by the code that needs it. The server can then run
// without a Cloudinary account, because only the character import uses it.
export const readMongoUri = () => read('MONGODB_URI', mongoUri);
export const readCloudinaryUrl = () => read('CLOUDINARY_URL', cloudinaryUrl);
export const readPort = () => read('PORT', port);

/** A problem the person running the app can fix. Shown without a stack trace. */
export class SetupError extends Error {}

function read<T>(name: string, schema: z.ZodType<T>): T {
  const value = process.env[name]?.trim() || undefined;
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  throw new SetupError(
    `${name} ${result.error.issues[0]?.message}. Set it in the .env file in the project's main folder.`,
  );
}
