import * as pdfjsLib from 'pdfjs-dist';
import { PageCache } from './pageCache.ts';
import type { PDFDocumentProxy, PDFPageProxy, PageViewport } from 'pdfjs-dist';

// pdfjs-dist v4: worker file is pdf.worker.min.mjs (or pdf.worker.mjs)
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url
).href;

export interface PageInfo {
  pageNumber: number;     // 1-indexed
  widthPts: number;       // PDF user-space width in points
  heightPts: number;      // PDF user-space height in points
  canvas: HTMLCanvasElement;
  viewport: PageViewport;
}

export interface PdfRenderer {
  doc: PDFDocumentProxy;
  numPages: number;
  /** trackCacheHit: main render path only — thumb/export calls must not pollute the seam. */
  loadPage(pageIndex: number, scale: number, trackCacheHit?: boolean): Promise<PageInfo>;
  getPageSizePts(pageIndex: number): Promise<{ widthPts: number; heightPts: number }>;
  destroy(): void;
  /** True after destroy(); late async work (lazy thumbnails) must bail. */
  isDestroyed(): boolean;
  /** True if the most recent loadPage() was served from the page cache (test seam). */
  lastRenderWasCacheHit(): boolean;
}

/**
 * Load a PDF from a Uint8Array and return a renderer.
 */
export async function loadPdf(bytes: Uint8Array): Promise<PdfRenderer> {
  const loadingTask = pdfjsLib.getDocument({ data: bytes.slice(0) });
  const doc = await loadingTask.promise;
  let destroyed = false;
  // Per-renderer page cache: dies with this closure when a structural op
  // destroys the renderer (page indices change meaning after reorder/delete).
  const pageCache = new PageCache();
  let lastWasCacheHit = false;

  return {
    doc,
    numPages: doc.numPages,

    async loadPage(pageIndex: number, scale: number, trackCacheHit = false): Promise<PageInfo> {
      if (destroyed) throw new Error('renderer destroyed');
      const page: PDFPageProxy = await doc.getPage(pageIndex + 1); // pdf.js is 1-indexed
      // Base dims at scale 1, then clamp the effective scale to the pixel cap
      // before any cache lookup / render.
      const baseViewport = page.getViewport({ scale: 1 });
      const effectiveScale = clampScaleToPixelCap(baseViewport.width, baseViewport.height, scale);
      const cached = pageCache.get(pageIndex, effectiveScale);
      if (cached) {
        if (trackCacheHit) lastWasCacheHit = true;
        return cached;
      }
      if (trackCacheHit) lastWasCacheHit = false;
      const viewport = page.getViewport({ scale: effectiveScale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);

      const ctx = canvas.getContext('2d')!;
      // v4: render only needs canvasContext + viewport
      await page.render({ canvasContext: ctx, viewport }).promise;

      const info: PageInfo = {
        pageNumber: pageIndex + 1,
        widthPts: baseViewport.width,
        heightPts: baseViewport.height,
        canvas,
        viewport,
      };
      pageCache.put(pageIndex, effectiveScale, info);
      return info;
    },

    async getPageSizePts(pageIndex: number): Promise<{ widthPts: number; heightPts: number }> {
      const page = await doc.getPage(pageIndex + 1);
      const viewport = page.getViewport({ scale: 1 });
      return { widthPts: viewport.width, heightPts: viewport.height };
    },

    destroy(): void {
      destroyed = true;
      doc.destroy();
    },
    isDestroyed(): boolean { return destroyed; },
    lastRenderWasCacheHit(): boolean { return lastWasCacheHit; },
  };
}

/** Clamp a scale so baseW*baseH*scale^2 does not exceed `cap` pixels. */
export function clampScaleToPixelCap(baseW: number, baseH: number, scale: number, cap = 100_000_000): number {
  if (!baseW || !baseH || baseW <= 0 || baseH <= 0 || !scale || scale <= 0) return scale;
  if (baseW * baseH * scale * scale > cap) return scale * Math.sqrt(cap / (baseW * baseH * scale * scale));
  return scale;
}

/**
 * Compute a zoom level that fits the page width into the given container width.
 */
export function fitWidthScale(pageWidthPts: number, containerWidth: number, margin = 40): number {
  return Math.max(0.1, (containerWidth - margin * 2) / pageWidthPts);
}

/**
 * Compute a zoom level that fits the page into the given container.
 */
export function fitPageScale(
  pageWidthPts: number, pageHeightPts: number,
  containerWidth: number, containerHeight: number,
  margin = 40
): number {
  const scaleW = (containerWidth - margin * 2) / pageWidthPts;
  const scaleH = (containerHeight - margin * 2) / pageHeightPts;
  return Math.max(0.1, Math.min(scaleW, scaleH));
}
