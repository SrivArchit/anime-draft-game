// npm run pictures:link. Makes the pictures that stand for the game outside of it, from its
// own sky, moon and card back:
//
//   client/public/icon.svg          the icon in the browser's tab
//   client/public/icon.png          the same, for a phone's home screen
//   client/public/link-preview.jpg  what WhatsApp and others show for a link to the game
//
// They are in git, because the host has no Chrome to make them with. Run it again after a
// change to the colours, the moon or the card back.

import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { Server } from 'socket.io';
import { startChrome, startPage } from './browser.ts';
import { makeConfig, makeShowcase } from './madeUpRooms.ts';

const publicFolder = fileURLToPath(new URL('../public/', import.meta.url));
const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const color = (name: string) => new RegExp(`--${name}: (#[0-9a-f]{6});`).exec(styles)?.[1] ?? '';

/** WhatsApp leaves out a larger file. */
const largestPreview = 300_000;

// A card back seen from close up: dark, with the moon. The line between its two shades has the
// same slope as the sky's moon.
const icon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect x="2" y="2" width="60" height="60" rx="12" fill="${color('card')}" stroke="${color('line-2')}" stroke-width="3"/>
  <circle cx="32" cy="32" r="18" fill="${color('purple')}"/>
  <path d="M15.9 40.1 A18 18 0 0 0 48.1 24 Z" fill="${color('moon-shade')}"/>
</svg>
`;

const http = createServer((_request, response) => response.writeHead(503).end());
new Server(http);
await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
const port = await startPage((http.address() as AddressInfo).port);
const { openWindow } = await startChrome();
const window = await openWindow();
await window.route('**/api/config', (route) => route.fulfill({ json: makeConfig(10) }));
await window.route('**/api/showcase', (route) => route.fulfill({ json: makeShowcase() }));

const page = await window.newPage();
await page.setViewportSize({ width: 1200, height: 630 });
await page.goto(`http://localhost:${port}`);
await page.locator('canvas').first().waitFor();
await page.evaluate(() => document.fonts.ready);
// Only the sky stays. Everything on it stands in the middle, because some apps cut the picture to a square.
await page.addStyleTag({
  content: `
    #root > :not([aria-hidden]) { visibility: hidden; }
    .link { position: fixed; inset: 0; z-index: 10; text-align: center; }
    .link .back { position: absolute; left: 50%; top: 122px; width: 132px; height: 184px; margin-left: -66px; border-radius: 12px;
      display: grid; place-items: center; border: 2px solid var(--line-2); background: var(--card); transform-origin: 50% 150%; }
    .link .back::after { content: ''; width: 26%; aspect-ratio: 1; border-radius: 50%; background: var(--purple); }
    .link h1 { position: absolute; inset: 364px 0 auto; font: 400 65px/1.15 var(--font-display); color: var(--text); }
    .link p { position: absolute; inset: 542px 0 auto; font: 500 24px/1.3 var(--font-body); color: var(--text); }`,
});
await page.evaluate(() => {
  const link = document.createElement('div');
  link.className = 'link';
  const backs = [-24, -12, 0, 12, 24].map((angle) => `<div class="back" style="transform: rotate(${angle}deg)"></div>`).join('');
  link.innerHTML = `${backs}<h1>Anime Attribute<br>Draft</h1><p>Build the strongest character, one attribute at a time.</p>`;
  document.body.append(link);
});
await page.waitForTimeout(1_000); // the sky fades in
const preview = `${publicFolder}link-preview.jpg`;
await page.screenshot({ path: preview, type: 'jpeg', quality: 88 });

writeFileSync(`${publicFolder}icon.svg`, icon);
await page.setViewportSize({ width: 180, height: 180 });
await page.setContent(`<body style="margin: 0; background: ${color('bg')}">${icon.replace('<svg ', '<svg style="display: block; width: 180px" ')}</body>`);
await page.screenshot({ path: `${publicFolder}icon.png` });

const { size } = statSync(preview);
console.log(`Saved icon.svg, icon.png and link-preview.jpg (${Math.round(size / 1_000)} kB) in client/public.`);
process.exit(size < largestPreview && color('card') && color('moon-shade') ? 0 : 1);
