import { estimateDataUrlBytes } from './webp-media';

export interface RasterizedPdfPage {
  pageNumber: number;
  dataUrl: string;
  byteLength: number;
  width: number;
  height: number;
}

export interface PdfRasterizeResult {
  pages: RasterizedPdfPage[];
  totalPages: number;
  truncated: boolean;
}

export interface PdfRasterizeOptions {
  maxPages?: number;
  maxDimension?: number;
  quality?: number;
  onPageProgress?: (current: number, totalToRender: number) => void;
}

let workerInitialized = false;

/**
 * Lazy-loads pdfjs-dist (0 KB initial bundle impact) and rasterizes pages
 * 1..min(numPages, maxPages = 8) sequentially to <= 1280px WebP data URLs.
 */
export async function rasterizePdfToWebpPages(
  file: File | Blob,
  opts: PdfRasterizeOptions = {}
): Promise<PdfRasterizeResult> {
  const maxPages = opts.maxPages ?? 8;
  const maxDimension = opts.maxDimension ?? 1280;
  const quality = opts.quality ?? 0.8;

  const pdfjs = await import('pdfjs-dist');
  if (!workerInitialized && pdfjs.GlobalWorkerOptions) {
    pdfjs.GlobalWorkerOptions.workerSrc = new URL(
      'pdfjs-dist/build/pdf.worker.min.mjs',
      import.meta.url
    ).toString();
    workerInitialized = true;
  }

  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(arrayBuffer)
  });

  const pdf = await loadingTask.promise;
  try {
    const totalPages = pdf.numPages;
    const pagesToRender = Math.min(totalPages, maxPages);
    const truncated = totalPages > maxPages;
    const pages: RasterizedPdfPage[] = [];

    for (let pageNum = 1; pageNum <= pagesToRender; pageNum += 1) {
      opts.onPageProgress?.(pageNum, pagesToRender);
      const page = await pdf.getPage(pageNum);
      const canvas = document.createElement('canvas');

      try {
        const unscaledViewport = page.getViewport({ scale: 1 });
        const longestEdge = Math.max(unscaledViewport.width, unscaledViewport.height, 1);
        const targetScale = Math.min(2.2, maxDimension / longestEdge);
        const viewport = page.getViewport({ scale: targetScale });

        canvas.width = Math.max(1, Math.round(viewport.width));
        canvas.height = Math.max(1, Math.round(viewport.height));

        const ctx = canvas.getContext('2d');
        if (!ctx) {
          throw new Error('Canvas 2D context unavailable during PDF rasterization.');
        }

        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        await page.render({
          canvasContext: ctx,
          viewport
        }).promise;

        let dataUrl = canvas.toDataURL('image/webp', quality);
        let byteLength = estimateDataUrlBytes(dataUrl);
        if (byteLength > 380000) {
          dataUrl = canvas.toDataURL('image/webp', 0.68);
          byteLength = estimateDataUrlBytes(dataUrl);
        }

        pages.push({
          pageNumber: pageNum,
          dataUrl,
          byteLength,
          width: canvas.width,
          height: canvas.height
        });
      } finally {
        try {
          page.cleanup();
        } catch {
          // ignore
        }
        canvas.width = 0;
        canvas.height = 0;
      }
    }

    return {
      pages,
      totalPages,
      truncated
    };
  } finally {
    try {
      await pdf.destroy();
    } catch {
      // ignore
    }
  }
}
