import { getApiBaseUrl } from '../config/api';

/**
 * MERIDIAN Media Pipeline & GCS CDN Resolver
 * Translates local .png/.jpg paths to optimized .webp, preserves /uploads/* paths,
 * and prepends VITE_MEDIA_CDN_URL in production or native API host for local uploads.
 */
const MEDIA_CDN_BASE = (import.meta?.env?.VITE_MEDIA_CDN_URL || '').replace(/\/+$/, '');

export function resolveMediaUrl(assetPath) {
  if (!assetPath) return '';
  if (/^(https?:|data:|blob:)/i.test(assetPath)) return assetPath;

  const normalized = assetPath.startsWith('/') ? assetPath : `/${assetPath}`;

  if (normalized.startsWith('/uploads/')) {
    if (MEDIA_CDN_BASE) {
      return `${MEDIA_CDN_BASE}${normalized}`;
    }
    const apiBase = getApiBaseUrl();
    return apiBase ? `${apiBase}${normalized}` : normalized;
  }

  const webpPath = normalized.replace(/\.(png|jpg|jpeg)$/i, '.webp');

  if (MEDIA_CDN_BASE) {
    return `${MEDIA_CDN_BASE}${webpPath}`;
  }
  return webpPath;
}

export function resolveVideoStream(videoPath) {
  if (!videoPath) return { hlsUrl: '', mp4Fallback: '' };
  const normalized = videoPath.startsWith('/') ? videoPath : `/${videoPath}`;
  const baseNoExt = normalized.replace(/\.(mp4|mov|webm)$/i, '');
  const prefix = MEDIA_CDN_BASE || '';

  return {
    hlsUrl: `${prefix}${baseNoExt}/index.m3u8`,
    mp4Fallback: `${prefix}${normalized}`
  };
}
