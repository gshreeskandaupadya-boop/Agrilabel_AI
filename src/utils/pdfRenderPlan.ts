/**
 * Pure planning for PDF page rendering (kept free of DOM/pdf.js imports
 * so it can be unit-tested in Node).
 *
 * Pages render at 200 DPI, but never above MAX_RENDER_PIXELS total
 * pixels: large-format label pages (e.g. bag labels with huge point
 * dimensions) otherwise produce canvases that exceed mobile browser
 * canvas limits (and far beyond what the server OCR downscale uses),
 * which made PDF scanning hang or fail on phones.
 */
export const PDF_RENDER_DPI = 200;
export const PDF_RENDER_SCALE = PDF_RENDER_DPI / 72;
export const MAX_RENDER_PIXELS = 16_000_000;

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
  return Math.min(PDF_RENDER_SCALE, capScale);
}

export function plannedRenderSize(
  pageWidthPt: number,
  pageHeightPt: number
): { scale: number; width: number; height: number } {
  const scale = computeRenderScale(pageWidthPt, pageHeightPt);
  return {
    scale,
    width: Math.max(1, Math.round(pageWidthPt * scale)),
    height: Math.max(1, Math.round(pageHeightPt * scale)),
  };
}
