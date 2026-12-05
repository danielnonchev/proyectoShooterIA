import { defineConfig } from 'vite';
import { lobbyDevServer } from './server/dev-server.js';
import { voicesManifest } from './server/voices-manifest.js';

export default defineConfig({
  // En desarrollo, /api/* (salas multijugador) lo sirve un servidor local en memoria.
  // En producción lo sirve el Worker de Cloudflare (server/worker.js).
  plugins: [lobbyDevServer(), voicesManifest()],
  server: { port: 5173, open: false, host: true },
  build: { target: 'es2022', chunkSizeWarningLimit: 4000 },
});
