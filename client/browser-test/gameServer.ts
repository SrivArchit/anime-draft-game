// The real start-up code with the real limits. Matches go into files instead of
// MongoDB, so a test can kill this process and start it again.
//
// Turns are long, unless the test asks for real ones. A test that isn't about the timer
// must never see the server pick because a slow computer took too long to click.

import { attributes, dailySettings, timing } from '../../server/src/config/game.ts';
import { readTrustedProxies } from '../../server/src/config/env.ts';
import { startServer } from '../../server/src/startServer.ts';
import type { CatalogueCharacter } from '../../server/src/persistence/characterCatalogue.ts';
import { makeFileDatabase } from '../../server/test/restart/fileDatabase.ts';
import { withFloors } from '../../server/test/tower/towerTest.ts';

const [folder = '', port = '0', turns = 'long', accountsOn = 'off', pageFolder = '', secretTitle = ''] = process.argv.slice(2);
if (turns === 'long') {
  // Hidden extra time: the page counts down the chosen seconds as usual, then waits at 0
  // for 10 minutes before the server would pick. Only this test entry can do this.
  timing.turnBufferMs += 10 * 60_000;
  Object.assign(dailySettings, { bufferMs: timing.turnBufferMs }); // the same for a daily question
}
const anime = ['Bleach', 'Death Note', 'Dragon Ball Z', 'Haikyu', 'Jujutsu Kaisen', 'Monster', 'Naruto', 'One Piece', 'Trigun', 'Vagabond'];
const toKey = (name: string) => name.toLowerCase().replaceAll(' ', '-');
const size = 10;

const catalogue = {
  categories: anime.map((name) => ({ key: toKey(name), name, characterCount: size })),
  characters: anime.flatMap((name, row): CatalogueCharacter[] =>
    Array.from({ length: size }, (_, index) => ({
      slug: `${toKey(name)}-${index}`,
      name: `Tony Tony Chopper ${row * size + index}`,
      title: 'Ship Doctor',
      anime: name,
      categoryKey: toKey(name),
      imageUrl: 'https://example.com/a.png',
      ratings: Object.fromEntries(attributes.map(({ key }, column) => [key, (row * 7 + index * 11 + column * 13) % 101])),
      ratingVersion: 1,
    })),
  ),
};

// Above floor 10 of the Tower: three made-up bosses.
if (secretTitle) catalogue.characters = withFloors(catalogue.characters, { 'naruto-3': null, 'monster-4': [20, 80], 'trigun-5': [60, 100] });

const database = { ...makeFileDatabase(folder), loadCatalogue: async () => catalogue };
// Stands in for Google: "good:rin" is its account "rin". The test page can have any of these ports.
const google = {
  clientId: 'made-up.apps.googleusercontent.com',
  addresses: Array.from({ length: 200 }, (_, index) => `http://localhost:${5_300 + index}`),
  check: async (credential: string) => /^good:(\w+)$/.exec(credential)?.[1] ?? null,
};
const accounts = accountsOn === 'accounts' ? { google } : null;
const server = await startServer({ host: '127.0.0.1', port: Number(port), database, trustedProxies: readTrustedProxies(), accounts, pageFolder: pageFolder || null, secretTitle: secretTitle || null });
console.log(`ready ${server.port}`);
