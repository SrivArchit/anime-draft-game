import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { createLogger, defineConfig, loadEnv, type Logger, type Plugin } from 'vite';

/** Where npm run dev:phone serves the page. README.md names it in the tunnel's command. */
const phonePort = 5173;

/** For npm run dev:phone. An invite link made at localhost would lead nowhere for anyone else. */
const explainPhoneAddress: Plugin = {
  name: 'explain-phone-address',
  configurePreviewServer(server) {
    const printUrls = server.printUrls;
    server.printUrls = () => {
      printUrls();
      const addresses = server.resolvedUrls?.network ?? [];
      if (addresses.length === 0) return;
      console.log('\n  To play with a phone on the same Wi-Fi, open this address on the phone AND on this PC:');
      for (const address of addresses) console.log(`    ${address}`);
      console.log('\n  To play with someone far away, run this in a second terminal. Open its address on this PC too:');
      console.log(`    cloudflared tunnel --url http://localhost:${phonePort}`);
      console.log("\n  Don't use localhost on this PC. Its invite links work for nobody else.\n");
    };
  },
};

/**
 * Puts a compressed copy beside each script, style sheet and text of the built page: index.js.br
 * and index.js.gz. The game server sends those, so it never compresses anything itself. The
 * strongest setting takes a few seconds, once.
 */
const compressFiles: Plugin = {
  name: 'compress-files',
  apply: 'build',
  writeBundle({ dir = '' }) {
    for (const name of readdirSync(dir, { recursive: true, encoding: 'utf8' })) {
      if (!/\.(js|css|svg|txt)$/.test(name)) continue; // pictures, sounds and fonts are compressed already
      const file = readFileSync(join(dir, name));
      writeFileSync(join(dir, `${name}.br`), brotliCompressSync(file));
      writeFileSync(join(dir, `${name}.gz`), gzipSync(file, { level: 9 }));
    }
  },
};

/**
 * For npm run dev:phone. A player who closes the tab or loses signal ends their connection
 * through Vite with ECONNRESET, and a game server that is restarting gives ECONNREFUSED.
 * Both are normal, and the game copes with them, so Vite doesn't print them.
 */
function createQuietLogger(): Logger {
  const logger = createLogger();
  const printError = logger.error;
  logger.error = (message, options) => {
    const code = (options?.error as { code?: unknown } | null | undefined)?.code;
    if (code === 'ECONNREFUSED' || code === 'ECONNRESET') return;
    printError(message, options);
  };
  return logger;
}

/**
 * A short fingerprint of each sound file's contents, by name. The page adds it to the file's
 * address, as in /sounds/pick.mp3?v=3f9a1c07d2. A file that is replaced under the same name
 * then has a new address, so browsers can't keep playing the copy they saved before.
 */
function soundVersions(): Record<string, string> {
  const folder = fileURLToPath(new URL('./public/sounds/', import.meta.url));
  const versions: Record<string, string> = {};
  for (const file of readdirSync(folder).filter((name) => name.endsWith('.mp3'))) {
    const fingerprint = createHash('sha256').update(readFileSync(folder + file)).digest('hex');
    versions[file.slice(0, -'.mp3'.length)] = fingerprint.slice(0, 10);
  }
  return versions;
}

export default defineConfig(({ mode, isPreview = false }) => {
  // Only PORT is read here. None of these settings reach the browser.
  const projectFolder = fileURLToPath(new URL('..', import.meta.url));
  const { PORT = '4000' } = loadEnv(mode, projectFolder, 'PORT');
  // The game server's own address. Windows can turn localhost into an IPv6
  // address, and nothing listens there.
  const server = `http://127.0.0.1:${PORT}`;

  return {
    plugins: [react(), tailwindcss(), compressFiles, explainPhoneAddress],
    ...(isPreview ? { customLogger: createQuietLogger() } : {}),
    // Read once when Vite starts. After replacing a sound, restart npm run dev.
    define: { __SOUND_VERSIONS__: JSON.stringify(soundVersions()) },
    server: {
      // Google's button needs to know which page it is on, also on http://localhost. Never do
      // this below, where people use the game: every picture's host would get the room's link.
      headers: { 'Referrer-Policy': 'no-referrer-when-downgrade' },
      // The browser talks only to Vite, which passes these paths to our server.
      // Both apps then share one address, so no cross-site (CORS) setup is needed.
      proxy: {
        // Not only the address: Vite would then change the Host header, and the server compares
        // that with the page's own address before anyone signs in.
        '/api': { target: server },
        '/socket.io': { target: server, ws: true },
      },
    },
    // Only npm run dev:phone uses this. It serves the built page to other people's devices.
    // Never let them reach the dev server above: it hands out this project's files, and so
    // the sheet with the ratings. It also reloads the page after a lost connection.
    preview: {
      port: phonePort,
      strictPort: true, // on another port, the tunnel would lead to some other program
      allowedHosts: ['.trycloudflare.com'],
      proxy: {
        // xfwd adds the address of whoever connected, so that players don't share one limit.
        '/api': { target: server, xfwd: true },
        '/socket.io': { target: server, ws: true, xfwd: true },
      },
    },
  };
});
