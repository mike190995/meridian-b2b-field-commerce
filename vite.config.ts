import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcssVite from '@tailwindcss/vite';
import { createMeridianApiMiddleware } from './server/api-middleware.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UPLOADS_ROOT = path.resolve(__dirname, 'data/uploads');

export default defineConfig(({ mode }) => {
  const loadedEnv = loadEnv(mode, process.cwd(), '');
  for (const [key, val] of Object.entries(loadedEnv)) {
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }

  return {
    plugins: [
      react(),
      tailwindcssVite(),
      {
        name: 'meridian-local-api-and-uploads',
        configureServer(server) {
          server.middlewares.use((req, res, next) => {
            const rawUrl = req.url || '/';
            const pathname = decodeURIComponent(rawUrl.split('?')[0]);
            if (!pathname.startsWith('/uploads/')) {
              return next();
            }

            const relSegment = pathname.slice('/uploads/'.length);
            const resolvedPath = path.resolve(UPLOADS_ROOT, relSegment);
            if (
              resolvedPath !== UPLOADS_ROOT &&
              !resolvedPath.startsWith(UPLOADS_ROOT + path.sep)
            ) {
              res.statusCode = 403;
              res.end('Forbidden');
              return;
            }

            if (!fs.existsSync(resolvedPath) || fs.statSync(resolvedPath).isDirectory()) {
              res.statusCode = 404;
              res.end('Upload asset not found');
              return;
            }

            const ext = path.extname(resolvedPath).toLowerCase();
            const mime =
              ext === '.webp'
                ? 'image/webp'
                : ext === '.png'
                ? 'image/png'
                : ext === '.jpg' || ext === '.jpeg'
                ? 'image/jpeg'
                : 'application/octet-stream';
            res.setHeader('Content-Type', mime);
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
            fs.createReadStream(resolvedPath).pipe(res);
          });

          server.middlewares.use(createMeridianApiMiddleware());
        }
      }
    ],
    server: {
      port: 5173,
      host: true,
      watch: {
        ignored: ['**/data/**', '**/data/uploads/**', '**/local-firestore-db.json', '**/cook/renders/**']
      }
    }
  };
});
