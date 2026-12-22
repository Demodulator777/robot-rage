import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', 'assets');
// Saved asset-editor overrides: the same default data folder as server/index.mjs.
const DATA_DIR = resolve(process.env.DATA_DIR || join(here, '..', '..', 'data'));

/**
 * Swap saved workshop preview images (asset editor) into a movie's index.json.
 * urlPath is the path under /assets, e.g. "/robotwars/index.json".
 */
function withAssetPreviews(urlPath: string, data: Buffer): Buffer | null {
  const m = /^\/([^/]+)\/index\.json$/.exec(urlPath);
  if (!m) return null;
  try {
    const store = JSON.parse(readFileSync(join(DATA_DIR, 'asset-textures.json'), 'utf8'));
    const previews = store?.__previews;
    if (!previews || typeof previews !== 'object' || Array.isArray(previews)) return null;
    const doc = JSON.parse(data.toString('utf8'));
    let changed = false;
    for (const member of Array.isArray(doc?.members) ? doc.members : []) {
      if (!member || typeof member.png !== 'string') continue;
      const url = previews[`${m[1]}/${member.png}`];
      if (typeof url === 'string' && url.startsWith('/asset-texture/')) {
        member.png = url;
        changed = true;
      }
    }
    return changed ? Buffer.from(JSON.stringify(doc), 'utf8') : null;
  } catch {
    return null;
  }
}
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
      '/laps': { target: server, changeOrigin: false },
      '/races': { target: server, changeOrigin: false },
      '/race': { target: server, changeOrigin: false },
      '/credits': { target: server, changeOrigin: false },
      '/garage': { target: server, changeOrigin: false },
      '/shop': { target: server, changeOrigin: false },
      '/props': { target: server, changeOrigin: false },
      '/prop-model': { target: server, changeOrigin: false },
      '/asset-textures': { target: server, changeOrigin: false },
      '/asset-texture': { target: server, changeOrigin: false },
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
          const urlPath = decodeURIComponent((req.url ?? '/').split('?')[0]);
          const path = normalize(join(root, urlPath));
          if (!path.startsWith(root)) return next();
          try {
            let data: Buffer = await readFile(path);
            if (urlPath.endsWith('/index.json')) data = withAssetPreviews(urlPath, data) ?? data;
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