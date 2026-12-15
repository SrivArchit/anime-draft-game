import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  // Only PORT is read here. None of these settings reach the browser.
  const projectFolder = fileURLToPath(new URL('..', import.meta.url));
  const { PORT = '4000' } = loadEnv(mode, projectFolder, 'PORT');
  const server = `http://localhost:${PORT}`;

  return {
    plugins: [react(), tailwindcss()],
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
