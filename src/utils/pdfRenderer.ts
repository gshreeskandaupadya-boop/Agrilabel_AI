import * as pdfjsLib from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { MAX_PDF_PAGES } from '../../shared/types';
import { computeRenderScale } from './pdfRenderPlan';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

export async function renderPdfToPngFiles(pdfFile: File): Promise<File[]> {
  const arrayBuffer = await pdfFile.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer });
  const pdf = await loadingTask.promise;
  const outputFiles: File[] = [];

  try {
  if (pdf.numPages === 0) {
    throw new Error(`PDF '${pdfFile.name}' contains 0 pages.`);
  }
  if (pdf.numPages > MAX_PDF_PAGES) {
    throw new Error(
      `PDF exceeds the ${MAX_PDF_PAGES}-page limit. Split it before scanning.`
    );
  }

  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const base = page.getViewport({scale:1});
    // Cap total pixels (not just DPI): huge-format pages otherwise exceed
    // mobile canvas limits and the render hangs/fails on phones.
    const safeScale = computeRenderScale(base.width, base.height);
    const viewport = page.getViewport({ scale: safeScale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not initialize canvas for PDF rendering.');
    }

    await page.render({ canvasContext: ctx, viewport, canvas }).promise;

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((b) => {
        if (b) resolve(b);
        else reject(new Error('Failed to encode PDF page to PNG.'));
      }, 'image/png');
    });

    const pageName = `${pdfFile.name.replace(/\.pdf$/i, '')}_page_${i}.png`;
    outputFiles.push(new File([blob], pageName, { type: 'image/png' }));
  }
  } finally {
    // Release the pdf.js worker document so repeated PDF picks do not
    // accumulate worker memory.
    await loadingTask.destroy().catch(() => {});
  }

  return outputFiles;
}
