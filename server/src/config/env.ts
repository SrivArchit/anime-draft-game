import { existsSync } from 'node:fs';
import { isIP } from 'node:net';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { readProxyList } from '../sockets/clientAddress.ts';
import { attributes, titles } from './game.ts';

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

// "on" is for a host that starts the new server before it stops the old one. The old one then
// hands its matches over through the database. See handover.ts.
const handover = z.enum(['on', 'off'], { error: 'must be on or off' }).default('off');

// Such as "strength 12, speed 9", with every attribute once. No message may repeat a weight,
// because messages are printed.
const attributeWeights = z
  .string()
  .optional()
  .transform((text, context) => {
    if (text === undefined) return null;
    const pairs = text.split(',').map((part) => part.trim().split(/[\s:=]+/));
    const keys = attributes.map(({ key }) => key);
    const weights = Object.fromEntries(pairs.map(([key = '', weight = '']) => [key, /^\d{1,3}$/.test(weight) ? Number(weight) : 0]));
    const isComplete = pairs.length === keys.length && pairs.every((pair) => pair.length === 2) && keys.every((key) => (weights[key] ?? 0) > 0);
    if (!isComplete) context.addIssue(`must have a whole number above 0 for each of ${keys.join(', ')}, with commas between them`);
    else if (Object.values(weights).reduce((sum, weight) => sum + weight, 0) !== 100) context.addIssue('must add up to 100');
    else return weights;
    return z.NEVER;
  });

// Accounts are off unless it says exactly "on", so a typing mistake can't turn them on.
const accounts = z.string().optional().transform((text) => text === 'on');

const googleClientId = z
  .string()
  .regex(/^[\w-]+\.apps\.googleusercontent\.com$/, 'must look like 1234-abcd.apps.googleusercontent.com')
  .optional();

// Such as "http://localhost:5173, https://game.example.com".
const googleAddresses = z
  .string()
  .default('')
  .transform((text) => text.split(',').map((part) => part.trim().replace(/\/$/, '').toLowerCase()).filter(Boolean))
  .refine((list) => list.every(isPageAddress), 'must be addresses separated by commas, such as http://localhost:5173, https://game.example.com');

// Such as "https://game.example.com". Links shared in WhatsApp need it for their picture.
const siteAddress = z
  .string()
  .optional()
  .transform((text) => text?.replace(/\/$/, '').toLowerCase() ?? null)
  .refine((text) => text === null || (text.startsWith('https://') && isPageAddress(text)), "must be the site's address, such as https://game.example.com");

function isPageAddress(text: string): boolean {
  return /^https?:\/\//.test(text) && URL.canParse(text) && new URL(text).origin === text;
}

// The name of the title for whoever beats the last floor of the Tower. Private until somebody
// has it, and messages are printed, so none may repeat it.
const secretTitle = z
  .string()
  .max(20, 'must have at most 20 characters') // as long as the other titles, so that it fits everywhere
  .refine((text) => titles.every(({ name }) => name.toLowerCase() !== text.toLowerCase()), 'must not be the name of another title')
  .optional()
  .transform((text) => text ?? null);

// Each setting is read only by the code that needs it. The server can then run
// without a Cloudinary account, because only the character import uses it.
export const readMongoUri = () => read('MONGODB_URI', mongoUri);
export const readCloudinaryUrl = () => read('CLOUDINARY_URL', cloudinaryUrl);
export const readHost = () => read('HOST', host);
export const readPort = () => read('PORT', port);
export const readStatusLine = () => read('STATUS_LINE', statusLine) === 'on';
/** Returns null if the setting is not there. */
export const readSiteAddress = () => read('SITE_ADDRESS', siteAddress);
export const readHandover = () => read('HANDOVER', handover) === 'on';
export const readAccounts = () => read('ACCOUNTS', accounts);
/** Null without a client ID. The page then has no Google button. */
export function readGoogle(): { clientId: string; addresses: string[] } | null {
  const clientId = read('GOOGLE_CLIENT_ID', googleClientId);
  const addresses = read('GOOGLE_ADDRESSES', googleAddresses);
  return clientId === undefined ? null : { clientId, addresses };
}
/** Returns null if the setting is not there. Private: never log it. */
export const readAttributeWeights = () => read('ATTRIBUTE_WEIGHTS', attributeWeights);
/** Returns null if the setting is not there. Then nobody gets the title. Private: never log it. */
export const readSecretTitle = () => read('SECRET_TITLE', secretTitle);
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
