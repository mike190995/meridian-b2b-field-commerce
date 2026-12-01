/**
 * MERIDIAN Client-Side WebP Compression & Signature Encoding Engine
 * Uses a single-concurrency queue (concurrency = 1) so multi-photo compression
 * never exhausts Android WebView or mobile browser heap memory.
 */

export interface CompressWebpOptions {
  maxDimension?: number;
  quality?: number;
  maxBytes?: number;
  squarePad?: boolean;
}

const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|heic|heif|bmp)$/i;
const PDF_EXT_RE = /\.pdf$/i;
const AUDIO_EXT_RE = /\.(ogg|mp3|wav|m4a|webm|aac|opus)$/i;
const TEXT_EXT_RE = /\.(txt|csv|tsv)$/i;

export function isSupportedImageFile(file: Pick<File, 'name' | 'type'>): boolean {
  const mime = String(file.type || '').toLowerCase();
  if (mime.startsWith('image/')) return true;
  return IMAGE_EXT_RE.test(String(file.name || ''));
}

export function isSupportedPdfFile(file: Pick<File, 'name' | 'type'>): boolean {
  const mime = String(file.type || '').toLowerCase();
  if (mime === 'application/pdf') return true;
  return PDF_EXT_RE.test(String(file.name || ''));
}

export function isSupportedAudioFile(file: Pick<File, 'name' | 'type'>): boolean {
  const mime = String(file.type || '').toLowerCase();
  if (mime.startsWith('audio/')) return true;
  return AUDIO_EXT_RE.test(String(file.name || ''));
}

export function isSupportedTextFile(file: Pick<File, 'name' | 'type'>): boolean {
  const mime = String(file.type || '').toLowerCase();
  if (mime.startsWith('text/')) return true;
  return TEXT_EXT_RE.test(String(file.name || ''));
}

export function inferMimeTypeFromFile(file: Pick<File, 'name' | 'type'>): string {
  const explicit = String(file.type || '').trim().toLowerCase();
  if (explicit && explicit !== 'application/octet-stream') {
    return explicit;
  }
  const lower = String(file.name || '').toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.heic')) return 'image/heic';
  if (lower.endsWith('.heif')) return 'image/heif';
  if (lower.endsWith('.bmp')) return 'image/bmp';
  if (IMAGE_EXT_RE.test(lower)) return 'image/jpeg';
  if (PDF_EXT_RE.test(lower)) return 'application/pdf';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.m4a')) return 'audio/mp4';
  if (lower.endsWith('.ogg') || lower.endsWith('.opus')) return 'audio/ogg';
  if (lower.endsWith('.webm')) return 'audio/webm';
  if (lower.endsWith('.csv')) return 'text/csv';
  if (TEXT_EXT_RE.test(lower)) return 'text/plain';
  return explicit || 'application/octet-stream';
}

export interface CompressedWebpResult {
  dataUrl: string;
  byteLength: number;
  width: number;
  height: number;
}

let compressionChain: Promise<unknown> = Promise.resolve();

function enqueueCompression<T>(task: () => Promise<T>): Promise<T> {
  const next = compressionChain.then(task, task);
  compressionChain = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

export function estimateDataUrlBytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return 0;
  const base64 = dataUrl.slice(commaIdx + 1);
  return Math.floor((base64.length * 3) / 4);
}

interface DecodedSource {
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}

async function decodeImageSource(file: File | Blob): Promise<DecodedSource> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, {
        imageOrientation: 'from-image'
      } as ImageBitmapOptions);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => {
          try {
            bitmap.close();
          } catch {
            // ignore
          }
        }
      };
    } catch {
      // fallback to HTMLImageElement below
    }
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Failed to decode selected image file.'));
      el.src = objectUrl;
    });
    return {
      source: img,
      width: img.naturalWidth || img.width || 1,
      height: img.naturalHeight || img.height || 1,
      cleanup: () => {
        try {
          URL.revokeObjectURL(objectUrl);
        } catch {
          // ignore
        }
      }
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

export function compressImageFileToWebp(
  file: File | Blob,
  opts: CompressWebpOptions = {}
): Promise<CompressedWebpResult> {
  const maxDimension = opts.maxDimension ?? 1024;
  const initialQuality = opts.quality ?? 0.82;
  const maxBytes = opts.maxBytes ?? 153600; // 150 KiB target
  const squarePad = Boolean(opts.squarePad);

  return enqueueCompression(async () => {
    const decoded = await decodeImageSource(file);
    const canvas = document.createElement('canvas');

    try {
      const srcW = Math.max(1, decoded.width);
      const srcH = Math.max(1, decoded.height);

      let targetW = srcW;
      let targetH = srcH;
      const longest = Math.max(srcW, srcH);
      if (longest > maxDimension) {
        const scale = maxDimension / longest;
        targetW = Math.max(1, Math.round(srcW * scale));
        targetH = Math.max(1, Math.round(srcH * scale));
      }

      if (squarePad) {
        canvas.width = maxDimension;
        canvas.height = maxDimension;
      } else {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('2D canvas context unavailable for WebP compression.');
      }

      // Fill solid white background so transparent PNGs render cleanly on catalog cards
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      if (squarePad) {
        const offsetX = Math.floor((maxDimension - targetW) / 2);
        const offsetY = Math.floor((maxDimension - targetH) / 2);
        ctx.drawImage(decoded.source, offsetX, offsetY, targetW, targetH);
      } else {
        ctx.drawImage(decoded.source, 0, 0, targetW, targetH);
      }

      const candidateQualities = [initialQuality, 0.72, 0.6];
      let finalDataUrl = '';
      let finalBytes = 0;

      for (const q of candidateQualities) {
        finalDataUrl = canvas.toDataURL('image/webp', q);
        if (!finalDataUrl.startsWith('data:image/webp')) {
          throw new Error('Browser WebView does not support WebP canvas encoding.');
        }
        finalBytes = estimateDataUrlBytes(finalDataUrl);
        if (finalBytes <= maxBytes) break;
      }

      return {
        dataUrl: finalDataUrl,
        byteLength: finalBytes,
        width: canvas.width,
        height: canvas.height
      };
    } finally {
      decoded.cleanup();
      canvas.width = 0;
      canvas.height = 0;
    }
  });
}

export function encodeCanvasSignatureWebp(sourceCanvas: HTMLCanvasElement): string {
  const outCanvas = document.createElement('canvas');
  outCanvas.width = 320;
  outCanvas.height = 100;
  try {
    const ctx = outCanvas.getContext('2d');
    if (!ctx) {
      return sourceCanvas.toDataURL('image/webp', 0.72);
    }
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, outCanvas.width, outCanvas.height);
    ctx.drawImage(sourceCanvas, 0, 0, outCanvas.width, outCanvas.height);
    return outCanvas.toDataURL('image/webp', 0.72);
  } finally {
    outCanvas.width = 0;
    outCanvas.height = 0;
  }
}
