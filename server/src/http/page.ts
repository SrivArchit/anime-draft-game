// Serves the built page, client/dist, from the game server itself. Then one address is
// enough, and everything on it is ours: the page, /api and the game's connection.
//
// The files are listed once, at the start. Whatever a request asks for is only looked up in
// that list and never used as a path, so nothing outside the folder can ever be reached.

import { Router, type Request, type Response } from 'express';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { extname, join, relative } from 'node:path';
import { isThisComputer } from '../accounts/ownPage.ts';

/** The page's own addresses. They all get index.html, and its code then shows the right page. */
const pages = [/^\/$/, /^\/room\/[A-Za-z0-9]{6}\/?$/, /^\/(profile|daily|tower|privacy)$/];

const yearInSeconds = 365 * 24 * 60 * 60;
const google = 'https://accounts.google.com/gsi';

/** What the browser may load and from where. Everything else on the page is refused, whoever put it there. */
const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' ${google}/client`,
  `style-src 'self' 'unsafe-inline' ${google}/style`,
  `frame-src ${google}/`,
  `connect-src 'self' ${google}/`,
  "img-src 'self' https: data:", // Google's button draws its logo from a data: address
  "font-src 'self' data:", // the build puts the smallest fonts into the style sheet
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'", // no other site may show the game in a frame
].join('; ');

type PageFile = {
  /** Its path inside the folder. */
  name: string;
  /** The compressed copies that the build made, by their name in Accept-Encoding. */
  copies: { br?: string; gzip?: string };
  /** For a sound and the link preview. Its address ends in ?v= and this, so a new file has a new address. */
  version: string | null;
};

const previewPicture = 'link-preview.jpg';

/**
 * Null when there is no built page, as with npm run dev on a fresh copy. `siteAddress` is the
 * site's own, such as https://game.example.com. Without it, shared links show no picture.
 */
export function createPageRouter(folder: string, siteAddress: string | null = null): Router | null {
  if (!existsSync(join(folder, 'index.html'))) return null;
  const files = listFiles(folder);
  const indexPage = addPreview(readFileSync(join(folder, 'index.html'), 'utf8'), siteAddress, files.get(`/${previewPicture}`)?.version ?? null);
  const router = Router();

  router.use((request, response, next) => {
    response.set({
      'Content-Security-Policy': contentSecurityPolicy,
      'X-Frame-Options': 'DENY',
      'X-Content-Type-Options': 'nosniff',
      // Google's window hands its answer to this page. "same-origin" alone would cut the two apart.
      'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
      // Other sites hear only the address of the game, never the room. Google's button needs that much,
      // and on this computer, without https, it needs the longer form.
      'Referrer-Policy': isThisComputer(request.hostname) ? 'no-referrer-when-downgrade' : 'strict-origin-when-cross-origin',
    });
    next();
  });

  // Not get('/*path'): that would try to read a broken address such as /% and fail.
  router.use((request, response, next) => {
    const file = files.get(request.path);
    if (!file || (request.method !== 'GET' && request.method !== 'HEAD')) return next();
    sendFile(folder, file, request, response);
  });

  router.get(pages, (_request, response) => {
    // Never kept: after an update it names other files, and the old ones are gone.
    response.set('Cache-Control', 'no-store').type('html').send(indexPage);
  });

  router.use((_request, response) => {
    response.status(404).set('Cache-Control', 'no-store').type('html').send(notFoundPage);
  });

  return router;
}

/**
 * WhatsApp and others read this from the page's first text and run none of its code, and they
 * need the picture's full address. There is no og:url: some apps would open that instead of
 * the link, and a room's link would lead to the start page.
 */
function addPreview(page: string, siteAddress: string | null, version: string | null): string {
  if (siteAddress === null || version === null) return page;
  const tags = [
    ['property="og:image"', `${siteAddress}/${previewPicture}?v=${version}`],
    ['property="og:image:type"', 'image/jpeg'],
    ['property="og:image:width"', '1200'],
    ['property="og:image:height"', '630'],
    ['property="og:image:alt"', 'Card backs in front of a purple moon over the sea'],
    ['name="twitter:card"', 'summary_large_image'],
  ].map(([name, content]) => `<meta ${name} content="${content}" />`);
  // A function, because a $ in a plain replacement text would mean something.
  return page.replace('</head>', () => `  ${tags.join('\n    ')}\n  </head>`);
}

function sendFile(folder: string, { name, copies, version }: PageFile, request: Request, response: Response): void {
  const isFingerprinted = name.startsWith('assets/') || (version !== null && request.query.v === version);
  response.set('Cache-Control', isFingerprinted ? `public, max-age=${yearInSeconds}, immutable` : 'no-cache');
  response.type(extname(name));
  let path = name;
  if (copies.br || copies.gzip) {
    response.vary('Accept-Encoding');
    const accepted = request.acceptsEncodings();
    const encoding = (['br', 'gzip'] as const).find((one) => copies[one] && accepted.includes(one));
    if (encoding) {
      response.set('Content-Encoding', encoding);
      path = copies[encoding]!;
    }
  }
  response.sendFile(path, { root: folder, dotfiles: 'allow', cacheControl: false }, (error) => {
    // Also called when the player closes the page halfway, and then there is nobody to answer.
    if (!error || response.headersSent) return;
    response.removeHeader('Content-Encoding');
    response.status(404).set('Cache-Control', 'no-store').type('html').send(notFoundPage);
  });
}

/** Every file by its address, such as /assets/index-3f9a.js. Only real files: a link to somewhere else isn't one. */
function listFiles(folder: string): Map<string, PageFile> {
  const names = new Set(
    readdirSync(folder, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => relative(folder, join(entry.parentPath, entry.name)).replaceAll('\\', '/')),
  );
  const files = new Map<string, PageFile>();
  for (const name of names) {
    const isCopy = /\.(br|gz)$/.test(name) && names.has(name.replace(/\.(br|gz)$/, ''));
    if (isCopy || name === 'index.html') continue;
    const copies = { ...(names.has(`${name}.br`) ? { br: `${name}.br` } : {}), ...(names.has(`${name}.gz`) ? { gzip: `${name}.gz` } : {}) };
    // For sounds as in client/vite.config.ts. Checked here, because during an update a new page can ask an old server.
    const version = name.startsWith('sounds/') || name === previewPicture ? createHash('sha256').update(readFileSync(join(folder, name))).digest('hex').slice(0, 10) : null;
    files.set(`/${name}`, { name, copies, version });
  }
  return files;
}

const notFoundPage = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Not found · Anime Attribute Draft</title>
    <style>
      body { margin: 0; padding: 20vh 24px; background: #09080d; color: #f4f1fa; font: 18px/1.5 sans-serif; text-align: center; }
      a { color: inherit; }
    </style>
  </head>
  <body>
    <h1>There is no such page.</h1>
    <p><a href="/">Open the game</a></p>
  </body>
</html>
`;
