import path from 'node:path';
import { createCanvas } from '@napi-rs/canvas';
import { MAX_PDF_PAGES } from '../shared/types.js';

/**
 * Server-side PDF page rendering (fallback path).
 *
 * The browser normally renders PDF pages for OCR. When that render
 * produces blank pages (e.g. JPEG2000/JBIG2 label art the browser could
 * not decode), OCR finds no text. The client also uploads the original
 * PDF, so the server can render the pages itself with pdf.js + canvas
 * and OCR those instead.
 *
 * Pages are yielded one at a time (canvas released before the next page
 * renders) so a multi-page PDF never holds every rendered page in
 * memory at once. This runs only when the embedded text layer is not
 * usable, so the pixel cap stays a safety bound, not the norm.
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

export interface RenderedPdfPage {
  page: number;
  buffer: Buffer;
}

/** Yields one rendered page buffer at a time; each canvas is freed before the next yield. */
export async function* renderPdfPages(buffer: Buffer): AsyncGenerator<RenderedPdfPage> {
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

    for (let n = 1; n <= pdf.numPages; n++) {
      const page = await pdf.getPage(n);
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let canvas: any = null;
      let pngBuffer: Buffer | null = null;
      try {
        const base = page.getViewport({ scale: 1 });
        const scale = Math.min(
          RENDER_SCALE,
          Math.sqrt(MAX_SERVER_RENDER_PIXELS / (base.width * base.height))
        );
        const viewport = page.getViewport({ scale });
        canvas = createCanvas(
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
        pngBuffer = Buffer.from(png);
      } finally {
        // Release the canvas backing store before yielding this page, so
        // OCR of page N never coexists with the canvas for page N.
        if (canvas) {
          canvas.width = 0;
          canvas.height = 0;
          canvas = null;
        }
        page.cleanup();
      }
      if (pngBuffer) yield { page: n, buffer: pngBuffer };
    }
  } finally {
    await task.destroy();
  }
}

/** Renders each PDF page to a PNG buffer. Throws on invalid/oversized PDFs. */
export async function renderPdfPageImages(buffer: Buffer): Promise<Buffer[]> {
  const pages: Buffer[] = [];
  for await (const rendered of renderPdfPages(buffer)) {
    pages.push(rendered.buffer);
  }
  return pages;
}
