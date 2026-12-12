import { defineConfig, type Plugin } from 'vite';
import { createLanHub } from './server/room-hub.mjs';

function prismLanPlugin(): Plugin {
  const hub = createLanHub();
  return {
    name: 'prism-strike-lan-hub',
    configureServer(server) {
      if (server.httpServer) {
        hub.attach(server.httpServer);
      }
      server.middlewares.use((req, res, next) => {
        const port = server.config.server.port ?? 5173;
        void hub
          .handleApiRequest(req, res, port)
          .then((handled) => {
            if (!handled) next();
          })
          .catch(next);
      });
    },
  };
}

export default defineConfig({
  plugins: [prismLanPlugin()],
  server: {
    host: '0.0.0.0',
    port: 5173,
    allowedHosts: true,
  },
  preview: {
    host: '0.0.0.0',
    port: 4173,
    allowedHosts: true,
  },
});
