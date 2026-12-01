import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { resolveAccessToken } from './firestore-store.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_UPLOADS_ROOT = path.resolve(__dirname, '../data/uploads');
const MAX_WEBP_BYTES = 512 * 1024; // 512 KiB hard server ceiling

function createHttpError(statusCode, code, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

export function validateWebpBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 16) {
    throw createHttpError(400, 'INVALID_WEBP_PAYLOAD', 'Uploaded image payload is empty or truncated.');
  }
  if (buffer.length > MAX_WEBP_BYTES) {
    throw createHttpError(
      413,
      'MEDIA_PAYLOAD_TOO_LARGE',
      `Compressed WebP exceeds 512 KiB ceiling (${Math.round(buffer.length / 1024)} KiB).`
    );
  }
  const riffHeader = buffer.subarray(0, 4).toString('ascii');
  const webpHeader = buffer.subarray(8, 12).toString('ascii');
  if (riffHeader !== 'RIFF' || webpHeader !== 'WEBP') {
    throw createHttpError(
      400,
      'UNSUPPORTED_MEDIA_TYPE',
      'Only valid RIFF WebP binary images are accepted.'
    );
  }
}

/**
 * Stores a compressed WebP product photo in Google Cloud Storage (via zero-dependency JSON Multipart REST)
 * when `GCS_MEDIA_BUCKET` is configured, or locally in `data/uploads/products/` during local development.
 * Fails closed (`503 MEDIA_STORAGE_UNCONFIGURED`) on Cloud Run (`K_SERVICE`) if `GCS_MEDIA_BUCKET` is missing.
 */
export async function storeProductWebp({
  skuHint = 'product',
  mimeType = 'image/webp',
  dataBase64 = '',
  uploadsDir = DEFAULT_UPLOADS_ROOT,
  fetchImpl = fetch
}) {
  if (mimeType && String(mimeType).toLowerCase() !== 'image/webp') {
    throw createHttpError(400, 'UNSUPPORTED_MEDIA_TYPE', 'Media upload mimeType must be image/webp.');
  }

  const cleanBase64 = String(dataBase64 || '')
    .trim()
    .replace(/^data:image\/webp;base64,/i, '');

  if (!cleanBase64) {
    throw createHttpError(400, 'INVALID_WEBP_PAYLOAD', 'Missing base64 WebP image payload.');
  }

  const buffer = Buffer.from(cleanBase64, 'base64');
  validateWebpBuffer(buffer);

  const safeSku =
    String(skuHint || 'product')
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40)
      .toLowerCase() || 'product';

  const hashSuffix = crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 10);
  const fileName = `${safeSku}-${Date.now()}-${hashSuffix}.webp`;
  const objectPath = `products/${fileName}`;

  const gcsBucket = String(process.env.GCS_MEDIA_BUCKET || '').trim();
  if (process.env.K_SERVICE && !gcsBucket) {
    throw createHttpError(
      503,
      'MEDIA_STORAGE_UNCONFIGURED',
      'GCS_MEDIA_BUCKET must be configured on Cloud Run so uploaded product photos persist across container restarts.'
    );
  }

  if (gcsBucket) {
    const token = await resolveAccessToken();
    if (!token) {
      throw createHttpError(
        503,
        'MEDIA_STORAGE_UNCONFIGURED',
        'Unable to obtain GCP OAuth2 access token for GCS media upload.'
      );
    }

    const boundary = `meridian_webp_${crypto.randomBytes(12).toString('hex')}`;
    const metadataJson = JSON.stringify({
      name: objectPath,
      contentType: 'image/webp',
      cacheControl: 'public, max-age=31536000, immutable'
    });

    const preamble = Buffer.from(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadataJson}\r\n--${boundary}\r\nContent-Type: image/webp\r\n\r\n`,
      'utf8'
    );
    const epilogue = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
    const multipartBody = Buffer.concat([preamble, buffer, epilogue]);

    const uploadUrl = `https://storage.googleapis.com/upload/storage/v1/b/${encodeURIComponent(
      gcsBucket
    )}/o?uploadType=multipart`;

    const res = await fetchImpl(uploadUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': `multipart/related; boundary=${boundary}`,
        'Content-Length': String(multipartBody.length)
      },
      body: multipartBody
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      throw createHttpError(
        502,
        'GCS_UPLOAD_FAILED',
        `Google Cloud Storage upload failed (${res.status}): ${detail.slice(0, 140)}`
      );
    }

    const cdnBase = String(process.env.VITE_MEDIA_CDN_URL || '').trim().replace(/\/+$/, '');
    const publicUrl = cdnBase
      ? `${cdnBase}/${objectPath}`
      : `https://storage.googleapis.com/${gcsBucket}/${objectPath}`;

    return {
      imageUrl: publicUrl,
      bytes: buffer.length
    };
  }

  const targetDir = path.resolve(uploadsDir, 'products');
  if (!fs.existsSync(targetDir)) {
    fs.mkdirSync(targetDir, { recursive: true });
  }
  const fullPath = path.join(targetDir, fileName);
  fs.writeFileSync(fullPath, buffer);

  return {
    imageUrl: `/uploads/products/${fileName}`,
    bytes: buffer.length
  };
}
