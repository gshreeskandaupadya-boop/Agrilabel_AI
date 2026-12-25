/**
 * Pure planning for PDF page rendering (kept free of DOM/pdf.js imports
 * so it can be unit-tested in Node).
 *
 * OCR pages render at 200 DPI but never above MAX_RENDER_PIXELS total
 * pixels or MAX_RENDER_LONG_SIDE on the longest side: large-format label
 * pages (e.g. bag labels with huge point dimensions) otherwise produce
 * canvases that exceed mobile browser canvas limits. Pages whose text
 * layer is already good only need a low-resolution preview for display,
 * evidence boxes and cloud review.
 */
export const PDF_RENDER_DPI = 200;
export const PDF_RENDER_SCALE = PDF_RENDER_DPI / 72;
export const MAX_RENDER_PIXELS = 12_000_000;
export const MAX_RENDER_LONG_SIDE = 3600;
export const PREVIEW_RENDER_LONG_SIDE = 1400;
export const MAX_PREVIEW_PIXELS = 2_000_000;

export function computeRenderScale(pageWidthPt: number, pageHeightPt: number): number {
  if (
    !Number.isFinite(pageWidthPt) ||
    !Number.isFinite(pageHeightPt) ||
    pageWidthPt <= 0 ||
    pageHeightPt <= 0
  ) {
    return PDF_RENDER_SCALE;
  }
  const capScale = Math.sqrt(MAX_RENDER_PIXELS / (pageWidthPt * pageHeightPt));
  const longSideScale = MAX_RENDER_LONG_SIDE / Math.max(pageWidthPt, pageHeightPt);
  return Math.min(PDF_RENDER_SCALE, capScale, longSideScale);
}

/** Low-resolution preview scale for pages with a good embedded text layer. */
export function computePreviewScale(pageWidthPt: number, pageHeightPt: number): number {
  if (
    !Number.isFinite(pageWidthPt) ||
    !Number.isFinite(pageHeightPt) ||
    pageWidthPt <= 0 ||
    pageHeightPt <= 0
  ) {
    return 1;
  }
  const capScale = Math.sqrt(MAX_PREVIEW_PIXELS / (pageWidthPt * pageHeightPt));
  const longSideScale = PREVIEW_RENDER_LONG_SIDE / Math.max(pageWidthPt, pageHeightPt);
  return Math.min(PDF_RENDER_SCALE, capScale, longSideScale);
}

export function plannedRenderSize(
  pageWidthPt: number,
  pageHeightPt: number,
  preview = false
): { scale: number; width: number; height: number } {
  const scale = preview
    ? computePreviewScale(pageWidthPt, pageHeightPt)
    : computeRenderScale(pageWidthPt, pageHeightPt);
  return {
    scale,
    width: Math.max(1, Math.round(pageWidthPt * scale)),
    height: Math.max(1, Math.round(pageHeightPt * scale)),
  };
}
