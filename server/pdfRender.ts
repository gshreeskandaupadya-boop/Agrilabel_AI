import path from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { MAX_PDF_PAGES } from '../shared/types.js';

/**
 * Server-side PDF page rendering (fallback path).
 *
 * The browser normally renders PDF pages to PNGs for OCR. When that
 * render produces blank pages (e.g. JPEG2000/JBIG2 label art the
 * browser could not decode), OCR finds no text. The client also
 * uploads the original PDF, so the server can render the pages
 * itself with pdf.js + canvas and OCR those instead.
 *
 * Pixel cap is deliberately lower than the client render: this runs
 * on memory-constrained hosts and only needs to be OCR-legible.
 */
const MAX_SERVER_RENDER_PIXELS = 8_000_000;
const RENDER_SCALE = 200 / 72;

function pdfjsDistPath(...parts: string[]): string {
  return path.join(process.cwd(), 'node_modules', 'pdfjs-dist', ...parts);
}

let configured = false;
function configurePdfjs(pdfjs: {
  GlobalWorkerOptions: { workerSrc?: string };
}): void {
  if (configured) return;
  configured = true;
  pdfjs.GlobalWorkerOptions.workerSrc = pdfjsDistPath(
    'legacy',
    'build',
    'pdf.worker.min.mjs'
  );
}

/** Renders each PDF page to a PNG buffer. Throws on invalid/oversized PDFs. */
export async function renderPdfPageImages(buffer: Buffer): Promise<Buffer[]> {
  if (!buffer.subarray(0, 1024).includes(Buffer.from('%PDF-'))) {
    throw new Error('Invalid PDF signature.');
  }
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  configurePdfjs(pdfjs as never);

  const task = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    disableFontFace: true,
    wasmUrl: pdfjsDistPath('wasm') + '/',
    standardFontDataUrl: pdfjsDistPath('standard_fonts') + '/',
    cMapUrl: pdfjsDistPath('cmaps') + '/',
    iccUrl: pdfjsDistPath('iccs') + '/',
  });
  try {
    const pdf = await task.promise;
    if (pdf.numPages === 0) throw new Error('PDF contains 0 pages.');
    if (pdf.numPages > MAX_PDF_PAGES) {
      throw new Error(`PDF exceeds the ${MAX_PDF_PAGES}-page limit.`);
    }

    const pages: Buffer[] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      try {
        const base = page.getViewport({ scale: 1 });
        const scale = Math.min(
          RENDER_SCALE,
          Math.sqrt(MAX_SERVER_RENDER_PIXELS / (base.width * base.height))
        );
        const viewport = page.getViewport({ scale });
        const canvas = createCanvas(
          Math.max(1, Math.round(viewport.width)),
          Math.max(1, Math.round(viewport.height))
        );
        const ctx = canvas.getContext('2d');
        // Pages without an explicit background stay transparent; OCR
        // preprocessing expects a normal light page background.
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({
          canvasContext: ctx as never,
          viewport,
          canvas: canvas as never,
        }).promise;
        const png =
          typeof (canvas as { encodeSync?: unknown }).encodeSync === 'function'
            ? (canvas as unknown as { encodeSync: (f: string) => Buffer }).encodeSync('png')
            : canvas.toBuffer('image/png');
        pages.push(Buffer.from(png));
      } finally {
        page.cleanup();
      }
    }
    return pages;
  } finally {
    await task.destroy();
  }
}
