import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type Plugin } from 'vite';

/** For npm run dev:phone. An invite link made at localhost would lead nowhere on a phone. */
const explainPhoneAddress: Plugin = {
  name: 'explain-phone-address',
  configureServer(server) {
    const printUrls = server.printUrls;
    server.printUrls = () => {
      printUrls();
      const addresses = server.resolvedUrls?.network ?? [];
      if (addresses.length === 0) return;
      console.log('\n  To play with a phone on the same Wi-Fi, open this address on the phone AND on this PC:');
      for (const address of addresses) console.log(`    ${address}`);
      console.log("  Don't use localhost on this PC. Its invite links don't work on the phone.\n");
    };
  },
};

export default defineConfig(({ mode }) => {
  // Only PORT is read here. None of these settings reach the browser.
  const projectFolder = fileURLToPath(new URL('..', import.meta.url));
  const { PORT = '4000' } = loadEnv(mode, projectFolder, 'PORT');
  // The game server's own address. Windows can turn localhost into an IPv6
  // address, and nothing listens there.
  const server = `http://127.0.0.1:${PORT}`;

  return {
    // Tailwind comes back in Phase 5b. It removes the browser's normal styles.
    plugins: [react(), explainPhoneAddress],
    server: {
      // The browser talks only to Vite, which passes these paths to our server.
      // Both apps then share one address, so no cross-site (CORS) setup is needed.
      proxy: {
        '/api': server,
        '/socket.io': { target: server, ws: true },
      },
    },
  };
});
