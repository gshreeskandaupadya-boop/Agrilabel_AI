import * as pdfjsLib from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { MAX_PDF_PAGES } from '../../shared/types';
import { computePreviewScale, computeRenderScale } from './pdfRenderPlan';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

// pdf.js loads image decoders (JPEG2000/JBIG2 wasm + JS fallbacks),
// standard fonts, CMaps and ICC profiles from these per-document
// factory URLs. Without serving them, pages whose label art uses
// JPEG2000/JBIG2 compression render blank in the browser and OCR
// reads nothing. Assets are vendored under public/pdfjs (copied
// from pdfjs-dist) and passed to getDocument below.
const PDFJS_ASSET_URLS = {
  wasmUrl: '/pdfjs/wasm/',
  standardFontDataUrl: '/pdfjs/standard_fonts/',
  cMapUrl: '/pdfjs/cmaps/',
  iccUrl: '/pdfjs/iccs/',
} as const;

/**
 * Mirrors the server's good-text-layer test: a page only gets a
 * low-resolution preview when its selectable text is substantial and
 * covers real label structure. Other pages render at OCR quality.
 */
function hasGoodTextLayer(text: string, wordCount: number): boolean {
  const clean = text.trim();
  if (clean.length < 180 || wordCount < 12) return false;
  const cues = [
    /^guaranteed analysis\b|^(?:composition|active ingredient)\b|^chemical composition\b/im.test(clean),
    /manufactured by|marketed by|guaranteed by\s*:/i.test(clean),
    /^(?:dose|dosage|directions for use|dose rates|application rate|rate of application)\b/im.test(clean),
    /^(?:first[ -]?aid|precautions|storage|warning|danger)\b/im.test(clean),
  ].filter(Boolean).length;
  return cues >= 2;
}

export async function renderPdfToImageFiles(pdfFile: File): Promise<File[]> {
  const arrayBuffer = await pdfFile.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer, ...PDFJS_ASSET_URLS });
  const pdf = await loadingTask.promise;
  const outputFiles: File[] = [];

  // One shared canvas, resized per page and released at the end: pages
  // are rendered, encoded and freed strictly one by one.
  const canvas = document.createElement('canvas');

  try {
    if (pdf.numPages === 0) {
      throw new Error(`PDF '${pdfFile.name}' contains 0 pages.`);
    }
    if (pdf.numPages > MAX_PDF_PAGES) {
      throw new Error(`PDF exceeds the ${MAX_PDF_PAGES}-page limit.`);
    }

    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      try {
        const base = page.getViewport({ scale: 1 });

        // Decide the render size from this page's own text layer before
        // drawing anything: good text → small preview; otherwise full
        // OCR-keyed render (still capped by the shared pixel/long-side plan).
        let text = '';
        let wordCount = 0;
        try {
          const content = await page.getTextContent();
          for (const item of content.items) {
            if (!('str' in item)) continue;
            if (item.str.trim()) wordCount += 1;
            text += item.str;
            text += item.hasEOL ? '\n' : ' ';
          }
        } catch {
          text = '';
          wordCount = 0;
        }
        const previewOnly = hasGoodTextLayer(text, wordCount);
        const safeScale = previewOnly
          ? computePreviewScale(base.width, base.height)
          : computeRenderScale(base.width, base.height);
        const viewport = page.getViewport({ scale: safeScale });

        canvas.width = Math.max(1, Math.round(viewport.width));
        canvas.height = Math.max(1, Math.round(viewport.height));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          throw new Error('Could not initialize canvas for PDF rendering.');
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        await page.render({ canvasContext: ctx, viewport, canvas }).promise;

        // OCR pages are encoded losslessly: measured on real fixtures a
        // JPEG re-encode at this size garbles small print (grade tokens)
        // enough to lose fields. Preview-only pages (good text layer,
        // never OCRed) stay small JPEGs.
        const blob = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob(
            (b) => {
              if (b) resolve(b);
              else reject(new Error('Failed to encode PDF page.'));
            },
            previewOnly ? 'image/jpeg' : 'image/png',
            0.9
          );
        });

        const ext = previewOnly ? 'jpg' : 'png';
        const pageName = `${pdfFile.name.replace(/\.pdf$/i, '')}_page_${i}.${ext}`;
        outputFiles.push(
          new File([blob], pageName, { type: previewOnly ? 'image/jpeg' : 'image/png' })
        );
      } finally {
        page.cleanup();
      }
    }
  } finally {
    canvas.width = 1;
    canvas.height = 1;
    // Release the pdf.js worker document so repeated PDF picks do not
    // accumulate worker memory.
    await loadingTask.destroy().catch(() => {});
  }

  return outputFiles;
}

/** Backward-compatible name; OCR pages are PNGs, preview pages JPEGs. */
export async function renderPdfToPngFiles(pdfFile: File): Promise<File[]> {
  return renderPdfToImageFiles(pdfFile);
}
