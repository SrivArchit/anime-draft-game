// The real start-up code with the real limits. Matches go into files instead of
// MongoDB, so a test can kill this process and start it again.

import { attributes } from '../../server/src/config/game.ts';
import { readTrustedProxies } from '../../server/src/config/env.ts';
import { startServer } from '../../server/src/startServer.ts';
import { makeFileDatabase } from '../../server/test/restart/fileDatabase.ts';

const [folder = '', port = '0'] = process.argv.slice(2);
const anime = ['Bleach', 'Death Note', 'Dragon Ball Z', 'Haikyu', 'Jujutsu Kaisen', 'Monster', 'Naruto', 'One Piece', 'Trigun', 'Vagabond'];
const toKey = (name: string) => name.toLowerCase().replaceAll(' ', '-');
const size = 10;

const catalogue = {
  categories: anime.map((name) => ({ key: toKey(name), name, characterCount: size })),
  characters: anime.flatMap((name, row) =>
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

const database = { ...makeFileDatabase(folder), loadCatalogue: async () => catalogue };
const server = await startServer({ host: '127.0.0.1', port: Number(port), database, trustedProxies: readTrustedProxies() });
console.log(`ready ${server.port}`);
