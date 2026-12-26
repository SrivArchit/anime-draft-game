import { existsSync } from 'node:fs';
import { isIP } from 'node:net';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { readProxyList } from '../sockets/clientAddress.ts';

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

// 127.0.0.1 means that only this computer can connect. vite.config.ts uses it too.
const host = z
  .string()
  .refine((address) => isIP(address) !== 0, 'must be an IP address, such as 127.0.0.1 or 0.0.0.0')
  .default('127.0.0.1');

const port = z.coerce.number().int().min(1).max(65535).default(4000);

// Not set means that the server trusts nobody's word about an address.
const trustedProxies = z
  .string()
  .optional()
  .transform((text, context) => {
    if (text === undefined) return null;
    const list = readProxyList(text);
    if (list) return list;
    context.addIssue('must be addresses or ranges separated by commas, such as 10.0.0.0/8, 203.0.113.7');
    return z.NEVER; // tells Zod that there is no value
  });

// "on" prints one status line a minute: how quickly each player's page gets answers, how
// late the server's own timers run, the last save and the free memory. Only server/phone.env sets it.
const statusLine = z.enum(['on', 'off'], { error: 'must be on or off' }).default('off');

// Each setting is read only by the code that needs it. The server can then run
// without a Cloudinary account, because only the character import uses it.
export const readMongoUri = () => read('MONGODB_URI', mongoUri);
export const readCloudinaryUrl = () => read('CLOUDINARY_URL', cloudinaryUrl);
export const readHost = () => read('HOST', host);
export const readPort = () => read('PORT', port);
export const readStatusLine = () => read('STATUS_LINE', statusLine) === 'on';
/** Returns null if the setting is not there. */
export const readTrustedProxies = () => read('TRUSTED_PROXY', trustedProxies);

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
