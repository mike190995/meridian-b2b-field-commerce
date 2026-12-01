import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function loadDotEnvIfPresent() {
  const envPath = path.join(ROOT_DIR, '.env');
  if (!fs.existsSync(envPath)) return;
  try {
    const raw = fs.readFileSync(envPath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eqIdx = trimmed.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      let val = trimmed.slice(eqIdx + 1).trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1);
      }
      if (process.env[key] === undefined) {
        process.env[key] = val;
      }
    }
  } catch {
    // Ignore malformed local .env
  }
}

loadDotEnvIfPresent();

const { createMeridianApiMiddleware } = await import('./api-middleware.mjs');

const DIST_DIR = path.resolve(ROOT_DIR, 'dist');
const DEFAULT_UPLOADS_DIR = path.resolve(ROOT_DIR, 'data/uploads');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon'
};

export function createMeridianProdServer(options = {}) {
  const uploadsRoot = path.resolve(options.uploadsDir || DEFAULT_UPLOADS_DIR);
  const distRoot = path.resolve(options.distDir || DIST_DIR);
  const apiMiddleware = createMeridianApiMiddleware(options);

  return http.createServer((req, res) => {
    apiMiddleware(req, res, () => {
      const urlObj = new URL(req.url || '/', 'http://localhost');
      let pathname = '/';
      try {
        pathname = decodeURIComponent(urlObj.pathname);
      } catch {
        res.statusCode = 400;
        res.end('Malformed URI');
        return;
      }

      if (pathname.startsWith('/uploads/')) {
        const relSegment = pathname.slice('/uploads/'.length);
        const resolvedUpload = path.resolve(uploadsRoot, relSegment);
        if (
          resolvedUpload !== uploadsRoot &&
          !resolvedUpload.startsWith(uploadsRoot + path.sep)
        ) {
          res.statusCode = 403;
          res.end('Forbidden');
          return;
        }
        if (!fs.existsSync(resolvedUpload) || fs.statSync(resolvedUpload).isDirectory()) {
          res.statusCode = 404;
          res.end('Upload not found');
          return;
        }
        const ext = path.extname(resolvedUpload).toLowerCase();
        res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        fs.createReadStream(resolvedUpload).pipe(res);
        return;
      }

      let filePath = path.resolve(distRoot, '.' + pathname);
      if (filePath !== distRoot && !filePath.startsWith(distRoot + path.sep)) {
        res.statusCode = 403;
        res.end('Forbidden');
        return;
      }

      if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
        filePath = path.join(filePath, 'index.html');
      }

      if (!fs.existsSync(filePath)) {
        filePath = path.join(distRoot, 'index.html');
      }

      if (!fs.existsSync(filePath)) {
        res.statusCode = 404;
        res.end('Not found. Run npm run build first.');
        return;
      }

      const ext = path.extname(filePath).toLowerCase();
      res.setHeader('Content-Type', MIME_TYPES[ext] || 'application/octet-stream');
      if (ext === '.html') {
        res.setHeader('Cache-Control', 'no-cache');
      }
      fs.createReadStream(filePath).pipe(res);
    });
  });
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectRun) {
  const port = Number(process.env.PORT || 8080);
  const server = createMeridianProdServer();
  server.listen(port, () => {
    console.log(`[MERIDIAN Server] Listening on http://localhost:${port}`);
  });
}
