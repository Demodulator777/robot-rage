import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', 'assets');
// The game server the port talks to (login, robots, lobby, matches). A test server by
// default; never the shared one on 8090 while developing.
const server = process.env.RR_SERVER ?? 'http://127.0.0.1:8091';

// Rewrite clean URLs (/platform, /index, ...) to their .html files in dev/preview.
function cleanUrlsMiddleware(req: any, _res: any, next: any) {
  const url = (req.url || '').split('?')[0];
  if (url && !url.includes('.') && url !== '/' && existsSync(join(here, url.slice(1) + '.html'))) {
    req.url = url + '.html' + (req.url || '').slice(url.length);
  }
  next();
}

// The extracted game assets (port/assets, never committed) are served as /assets.
// public/ holds the web app manifest (its icon is a game bitmap from /assets).
export default defineConfig({
  publicDir: 'public',
  server: {
    port: 8092,
    host: '127.0.0.1',
    fs: { allow: ['..'] },
    proxy: {
      // Keep the Host header: the server builds main.ini's URLs from it, and they must
      // point back here (same origin).
      '/api': { target: server, changeOrigin: false },
      '^/game/': { target: server, changeOrigin: false },
      '/ws': { target: server, ws: true, changeOrigin: false },
      '/maps': { target: server, changeOrigin: false },
      '/props': { target: server, changeOrigin: false },
      '/prop-model': { target: server, changeOrigin: false },
      '/admin': { target: server, changeOrigin: false },
    },
  },
  preview: {
    port: 8093,
    host: '127.0.0.1',
  },
  // The production build is the game (game.html, from the loader), served by the game
  // server (server/index.mjs, APP_DIR) as its front page, along with privacy, paintbot,
  // and index.html (used by ?editor and arena shortcuts). Its hashed files go to /app:
  // /assets is the game's.
  build: {
    assetsDir: 'app',
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      input: {
        game: 'game.html',
        ...(existsSync(join(here, 'index.html')) && { index: 'index.html' }),
        ...(existsSync(join(here, 'platform.html')) && { platform: 'platform.html' }),
        ...(existsSync(join(here, 'privacy.html')) && { privacy: 'privacy.html' }),
        ...(existsSync(join(here, 'paintbot.html')) && { paintbot: 'paintbot.html' }),
      },
    },
  },
  plugins: [
    {
      name: 'game-assets',
      configureServer(server) {
        server.middlewares.use('/assets', async (req, res, next) => {
          const path = normalize(join(root, decodeURIComponent((req.url ?? '/').split('?')[0])));
          if (!path.startsWith(root)) return next();
          try {
            const data = await readFile(path);
            const type = path.endsWith('.json') ? 'application/json' : path.endsWith('.png') ? 'image/png' : 'application/octet-stream';
            res.setHeader('Content-Type', type);
            res.end(data);
          } catch {
            next();
          }
        });
      },
    },
    {
      name: 'clean-urls',
      configureServer(server) {
        server.middlewares.use(cleanUrlsMiddleware);
      },
      configurePreviewServer(server) {
        server.middlewares.use(cleanUrlsMiddleware);
      },
    },
  ],
});