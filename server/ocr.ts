import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { createWorker, PSM } from 'tesseract.js';
import { extractPdfText } from './pdfText.js';
import { renderPdfPages } from './pdfRender.js';
import {
  OCRDiagnostic,
  OCRScanResult,
  OCRSourceResult,
  OCRWord,
  ProductCategory,
  MAX_PDF_PAGES,
} from '../shared/types.js';
import {
  LoadedPageImage,
  assessImageQuality,
  loadImageBuffer,
  preprocessForOcr,
} from './imageQuality.js';

export interface UploadedSideInput {
  pages: Array<{ buffer: Buffer; filename: string; page: number }>;
  rotationDeg: number;
  originalPdf?: Buffer;
}

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TESSDATA_CACHE_DIR = path.join(REPO_ROOT, '.tessdata-cache');

let lastOcrTest = { passed: false, detail: 'OCR recognition has not yet been tested.' };

function ensureCacheDir() {
  if (!fs.existsSync(TESSDATA_CACHE_DIR)) {
    fs.mkdirSync(TESSDATA_CACHE_DIR, { recursive: true });
  }
}

export function getOcrDiagnostics(
  requestedLanguages: readonly string[] = ['eng', 'hin', 'kan']
): OCRDiagnostic {
  const installed = ['eng', 'hin'].filter((lang) => {
    try { return fs.statSync(path.join(TESSDATA_CACHE_DIR, lang + '.traineddata')).size > 100_000; }
    catch { return false; }
  });
  const requested = [...requestedLanguages];
  // Kannada OCR is disabled by design (not yet verified on real Kannada
  // labels); it must never be reported as a missing language pack.
  const missing = requested.filter((l) => l !== 'kan' && !installed.includes(l));
  return {
    executable_found: installed.length > 0,
    executable_path: 'tesseract.js (WebAssembly local worker)',
    version: 'Tesseract.js 7 WASM (LSTM)',
    installed_languages: installed,
    requested_languages: requested,
    missing_languages: missing,
    kannada_ocr_enabled: false,
    ocr_test_passed: lastOcrTest.passed,
    ocr_test_detail: lastOcrTest.detail,
  };
}

export function buildScanKey(
  front: UploadedSideInput | null,
  back: UploadedSideInput | null,
  category: ProductCategory,
  languages: readonly string[],
  rotations: [number, number],
  engineVersion: string | null
): string {
  const h = crypto.createHash('sha256');
  for (const side of [front, back]) {
    if (!side) {
      h.update('empty');
      continue;
    }
    if (side.originalPdf) h.update(side.originalPdf);
    for (const p of side.pages) {
      h.update(String(p.buffer.length));
      h.update(p.filename);
      h.update(p.buffer);
    }
  }
  h.update(JSON.stringify({ category, languages, rotations, engineVersion, v: 'preprocess-v4-targeted-grade' }));
  return h.digest('hex');
}

function scaleBoxToOriginal(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  scaleX: number,
  scaleY: number,
  origWidth: number,
  origHeight: number
): { x: number; y: number; width: number; height: number } {
  const sx = scaleX > 0 ? scaleX : 1;
  const sy = scaleY > 0 ? scaleY : 1;
  const left = Math.max(0, Math.min(origWidth, Math.round(x0 / sx)));
  const top = Math.max(0, Math.min(origHeight, Math.round(y0 / sy)));
  const right = Math.max(left, Math.min(origWidth, Math.round(x1 / sx)));
  const bottom = Math.max(top, Math.min(origHeight, Math.round(y1 / sy)));
  return {
    x: left,
    y: top,
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top),
  };
}

interface ExtractedPageWords {
  fullText: string;
  words: OCRWord[];
  meanConfidence: number | null;
}

function extractWordsFromPageData(
  data: Awaited<ReturnType<Awaited<ReturnType<typeof createWorker>>['recognize']>>['data'],
  imageId: string,
  pageNum: number,
  scaleX: number,
  scaleY: number,
  origWidth: number,
  origHeight: number
): ExtractedPageWords {
  const words: OCRWord[] = [];
  const confidences: number[] = [];
  const lineTexts: string[] = [];

  const blocks = data.blocks ?? [];
  blocks.forEach((block, blockIdx) => {
    (block.paragraphs ?? []).forEach((par, parIdx) => {
      (par.lines ?? []).forEach((line, lineIdx) => {
        const lineTokens: string[] = [];
        (line.words ?? []).forEach((w) => {
          const rawText = (w.text ?? '').trim();
          if (!rawText) return;
          lineTokens.push(rawText);
          const conf =
            typeof w.confidence === 'number' && w.confidence >= 0
              ? Math.max(0, Math.min(100, Math.round(w.confidence * 100) / 100))
              : null;
          if (conf !== null) confidences.push(conf);

          const box = scaleBoxToOriginal(
            w.bbox.x0,
            w.bbox.y0,
            w.bbox.x1,
            w.bbox.y1,
            scaleX,
            scaleY,
            origWidth,
            origHeight
          );
          words.push({
            word_id: `${imageId}_p${pageNum}_w${words.length + 1}`,
            text: rawText,
            confidence: conf,
            x: box.x,
            y: box.y,
            width: box.width,
            height: box.height,
            block_num: blockIdx + 1,
            par_num: parIdx + 1,
            line_num: lineIdx + 1,
            image_id: imageId,
            page: pageNum,
          });
        });
        if (lineTokens.length > 0) {
          lineTexts.push(lineTokens.join(' '));
        }
      });
    });
  });

  const fullText = lineTexts.length > 0 ? lineTexts.join('\n') : (data.text ?? '').trim();
  const meanConf = confidences.length
    ? Math.round((confidences.reduce((a, b) => a + b, 0) / confidences.length) * 100) / 100
    : null;

  return { fullText, words, meanConfidence: meanConf };
}

type OcrWorker = Awaited<ReturnType<typeof createWorker>>;

// One Tesseract worker per language set, reused across scans/pages.
// Creating a worker reloads the WASM engine and language packs every
// time, which dominated scan latency. Failed creations are evicted so
// the next scan retries instead of reusing a rejected promise.
const workerCache = new Map<string, Promise<OcrWorker>>();

// Workers are terminated after a few idle minutes so a quiet free-tier
// process does not sit on the WASM engine's memory between farmers.
const WORKER_IDLE_MS = 3 * 60_000;
let workerIdleTimer: ReturnType<typeof setTimeout> | null = null;

function clearWorkerIdleTimer(): void {
  if (workerIdleTimer) {
    clearTimeout(workerIdleTimer);
    workerIdleTimer = null;
  }
}

function scheduleWorkerIdleShutdown(): void {
  clearWorkerIdleTimer();
  workerIdleTimer = setTimeout(() => {
    workerIdleTimer = null;
    void shutdownOcrWorkers();
  }, WORKER_IDLE_MS);
  workerIdleTimer.unref?.();
}

function getWorker(langArg: string): Promise<OcrWorker> {
  const cached = workerCache.get(langArg);
  if (cached) return cached;
  const created = (async (): Promise<OcrWorker> => {
    ensureCacheDir();
    // Local language data only: no hidden CDN downloads or network hangs.
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let expired = false;
    const initialization = new Promise<OcrWorker>((resolve, reject) => {
      timeout = setTimeout(() => { expired = true; reject(new Error('OCR worker initialization timed out. Check the local language data.')); }, 20_000);
      createWorker(langArg, undefined, {
        langPath: TESSDATA_CACHE_DIR,
        cachePath: TESSDATA_CACHE_DIR,
        cacheMethod: 'none',
        gzip: false,
        errorHandler: (error) => { expired = true; reject(new Error(String(error))); },
      }).then((createdWorker) => {
        if (expired) void createdWorker.terminate();
        else resolve(createdWorker);
      }, reject);
    });
    try { return await initialization; } finally { clearTimeout(timeout); }
  })();
  created.catch(() => workerCache.delete(langArg));
  workerCache.set(langArg, created);
  return created;
}

async function recognizeProcessedImage(
  processedBuffer: Buffer,
  originalBuffer: Buffer,
  imageId: string,
  pageNum: number,
  languages: readonly string[],
  scaleX: number,
  scaleY: number,
  origWidth: number,
  origHeight: number
): Promise<{
  result: ExtractedPageWords;
  warnings: string[];
  error: string | null;
}> {
  const warnings: string[] = [];
  const langArg = languages.join('+');
  clearWorkerIdleTimer();

  try {
    const worker = await getWorker(langArg);
    await worker.setParameters({
      tessedit_pageseg_mode: PSM.AUTO,
    });

    const primary = await worker.recognize(processedBuffer, undefined, {
      text: true,
      blocks: true,
    });
    let extracted = extractWordsFromPageData(
      primary.data,
      imageId,
      pageNum,
      scaleX,
      scaleY,
      origWidth,
      origHeight
    );

    // Retry with sparse-text segmentation (PSM 11) if few words or low confidence
    if (
      extracted.words.length < 3 ||
      (extracted.meanConfidence !== null && extracted.meanConfidence < 48)
    ) {
      try {
        await worker.setParameters({
          tessedit_pageseg_mode: PSM.SPARSE_TEXT,
        });
        const sparse = await worker.recognize(processedBuffer, undefined, {
          text: true,
          blocks: true,
        });
        const sparseExtracted = extractWordsFromPageData(
          sparse.data,
          imageId,
          pageNum,
          scaleX,
          scaleY,
          origWidth,
          origHeight
        );
        const defaultScore =
          (extracted.meanConfidence ?? 0) + Math.min(extracted.words.length, 20);
        const sparseScore =
          (sparseExtracted.meanConfidence ?? 0) + Math.min(sparseExtracted.words.length, 20);

        if (sparseScore > defaultScore) {
          extracted = sparseExtracted;
          warnings.push(
            'Sparse-layout OCR retry (PSM 11) selected; verify every extracted field against the label.'
          );
        }
      } catch (retryErr) {
        warnings.push(
          `Sparse-layout OCR retry was unavailable: ${retryErr instanceof Error ? retryErr.message : String(retryErr)}`
        );
      }
    }

    // Re-read horizontal numeric grade candidates at original resolution. Full-page
    // OCR can confuse a small printed grade with rotated packaging artwork.
    const gradePattern = /^\d{1,2}[-:]\d{1,2}[-:]\d{1,2}$/;
    // Near-grade garbles (e.g. "270-0" from a compressed upload) are also
    // worth one cropped re-read; acceptance below still requires the strict
    // grade pattern at >=80 confidence, so this only widens the attempt.
    const nearGradePattern = /^\d{1,3}[-:]\d{1,3}([-:]\d{1,3})?$/;
    const candidates = extracted.words.filter(w=>(gradePattern.test(w.text) || (nearGradePattern.test(w.text) && (w.confidence??100)<40)) && w.width>w.height*1.3 && w.height>=8 && w.width>=30).slice(0,6);
    if (candidates.length) {
      await worker.setParameters({tessedit_pageseg_mode:PSM.SINGLE_LINE});
      for (const word of candidates) {
        try {
          const pad=Math.max(10,Math.round(word.height*0.5)), left=Math.max(0,word.x-pad), top=Math.max(0,word.y-pad);
          const width=Math.min(origWidth-left,word.width+2*pad),height=Math.min(origHeight-top,word.height+2*pad);
          if(width<10||height<10) continue;
          const cropped=await sharp(originalBuffer).extract({left,top,width,height}).greyscale().normalize().resize({width:Math.min(width*2,1400)}).png().toBuffer();
          const retry=await worker.recognize(cropped,undefined,{text:true,blocks:true});
          const text=retry.data.text.trim();
          if(!gradePattern.test(text)||retry.data.confidence<80) continue;
          // Keep only actual re-read tokens, with the real original crop coordinates.
          extracted.fullText+='\n'+text;
          extracted.words.push({...word,word_id:word.word_id+'_detail',text,confidence:retry.data.confidence,x:left,y:top,width,height,block_num:10000+extracted.words.length,line_num:1,par_num:1});
          warnings.push('A small printed numeric grade was re-read from the original image area.');
        } catch { /* Baseline OCR remains available. */ }
      }
    }
    lastOcrTest = { passed: Boolean(extracted.fullText.trim()), detail: extracted.fullText.trim() ? 'Local OCR successfully recognized text.' : 'OCR ran but did not find readable text.' };
    scheduleWorkerIdleShutdown();
    return { result: extracted, warnings, error: null };
  } catch (err) {
    lastOcrTest = { passed: false, detail: String(err) };
    scheduleWorkerIdleShutdown();
    return {
      result: { fullText: '', words: [], meanConfidence: null },
      warnings,
      error: `Tesseract OCR failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/** Terminates all cached workers (tests, process shutdown). */
export async function shutdownOcrWorkers(): Promise<void> {
  clearWorkerIdleTimer();
  const pending = [...workerCache.values()];
  workerCache.clear();
  await Promise.allSettled(
    pending.map(async (pendingWorker) => {
      try {
        (await pendingWorker).terminate();
      } catch {
        // Already gone
      }
    })
  );
}

// Scans run one at a time so the shared worker is never used concurrently
// (and peak memory stays within the free-tier limit). One further scan may
// wait; anything beyond that is refused immediately instead of buffering
// more uploads in memory.
let ocrScanActive = false;
const ocrScanWaiters: Array<() => void> = [];

function releaseOcrScanSlot(): void {
  const next = ocrScanWaiters.shift();
  if (next) next();
  else ocrScanActive = false;
}

export function scanOcr(
  front: UploadedSideInput,
  back: UploadedSideInput | null,
  category: ProductCategory,
  languages: readonly string[]
): Promise<{ ocrResult: OCRScanResult; loadedPages: LoadedPageImage[] }> {
  clearWorkerIdleTimer();
  const run = () => scanOcrInternal(front, back, category, languages);
  if (!ocrScanActive) {
    ocrScanActive = true;
    return run().finally(releaseOcrScanSlot);
  }
  if (ocrScanWaiters.length >= 1) {
    return Promise.reject(new Error('Please wait for the current scan to finish, then try again.'));
  }
  return new Promise((resolve, reject) => {
    ocrScanWaiters.push(() => {
      run().then(resolve, reject).finally(releaseOcrScanSlot);
    });
  });
}

/**
 * A PDF text layer is "good" for a page when it is substantial and covers
 * real label structure (analysis/composition, manufacturer, dose headings
 * or safety headings) — not merely a sprinkle of selectable text over
 * artwork that still needs OCR. Good pages skip OCR entirely.
 */
export function isGoodEmbeddedPdfText(text: string | undefined, wordCount: number): boolean {
  const clean = (text ?? '').trim();
  if (clean.length < 180 || wordCount < 12) return false;
  const cues = [
    /^guaranteed analysis\b|^(?:composition|active ingredient)\b|^chemical composition\b/im.test(clean),
    /manufactured by|marketed by|guaranteed by\s*:/i.test(clean),
    /^(?:dose|dosage|directions for use|dose rates|application rate|rate of application)\b/im.test(clean),
    /^(?:first[ -]?aid|precautions|storage|warning|danger)\b/im.test(clean),
  ].filter(Boolean).length;
  return cues >= 2;
}

async function scanOcrInternal(
  front: UploadedSideInput,
  back: UploadedSideInput | null,
  category: ProductCategory,
  languages: readonly string[]
): Promise<{ ocrResult: OCRScanResult; loadedPages: LoadedPageImage[] }> {
  const startMs = Date.now();
  const diag = getOcrDiagnostics(languages);

  if (!languages.length || languages.some((l) => !diag.installed_languages.includes(l))) {
    if (languages.includes('kan') && !diag.kannada_ocr_enabled) {
      throw new Error('Kannada OCR is disabled pending real-label review.');
    }
    throw new Error('Requested OCR language pack not installed. Select English or add the required .traineddata file to .tessdata-cache, then refresh OCR availability.');
  }

  const sources: OCRSourceResult[] = [];
  const loadedPages: LoadedPageImage[] = [];

  const inputs: Array<{ side: 'front' | 'back'; input: UploadedSideInput | null }> = [
    { side: 'front', input: front },
    { side: 'back', input: back },
  ];

  for (const { side, input } of inputs) {
    if (!input || !input.pages.length) continue;
    const sideStart = sources.length;
    if (sources.length + input.pages.length > MAX_PDF_PAGES) {
      throw new Error(`The scan exceeds the ${MAX_PDF_PAGES}-page total limit.`);
    }

    // Load + quality-check one page at a time. Buffers held from here on
    // are the normalised JPEGs (long side capped) — a few MB per page —
    // never the original uploads at full size.
    const sideLoaded: LoadedPageImage[] = [];
    const sideQuality: Array<{ report: OCRSourceResult['quality']; isBlank: boolean }> = [];
    for (const p of input.pages) {
      const loaded = await loadImageBuffer(
        p.buffer,
        p.filename,
        side,
        side,
        input.rotationDeg,
        p.page
      );
      sideLoaded.push(loaded);
      loadedPages.push(loaded);
      sideQuality.push(await assessImageQuality(loaded.buffer, loaded.orientation_angle));
    }

    // Embedded PDF text is extracted before any OCR. When a page's text
    // layer is good, OCR is skipped entirely for that page (the common
    // born-digital PDF case) and the report is built from selectable text.
    let embeddedPages: Array<{ text: string; words: OCRWord[] }> | null = null;
    let embeddedGood: boolean[] = sideLoaded.map(() => false);
    if (input.originalPdf && input.rotationDeg === 0) {
      try {
        embeddedPages = await extractPdfText(
          input.originalPdf,
          side,
          sideLoaded.map((l) => ({ width: l.width, height: l.height }))
        );
        embeddedGood = embeddedPages.map((page) => isGoodEmbeddedPdfText(page.text, page.words.length));
      } catch {
        embeddedPages = null;
      }
    }

    for (let i = 0; i < sideLoaded.length; i++) {
      const p = input.pages[i];
      const loaded = sideLoaded[i];
      const { report: quality, isBlank } = sideQuality[i];
      const block =
        isBlank || (quality.is_blurry && (quality.is_too_dark || quality.is_too_bright));
      const embedded = embeddedPages?.[i];
      const useEmbeddedOnly = Boolean(embedded?.text.trim()) && embeddedGood[i];

      let rawText = '';
      let words: OCRWord[] = [];
      let warnings: string[] = [];
      let error: string | null = null;
      let processedWidth = loaded.width;
      let processedHeight = loaded.height;
      let scaleX = 1;
      let scaleY = 1;

      if (useEmbeddedOnly) {
        warnings = [
          'Original embedded PDF text was used for this page; image OCR was skipped. PDF text has no OCR confidence score; verify against visible label.',
        ];
      } else if (block) {
        warnings = ['Image appears blank or unreadable. Retake the photo.'];
      } else {
        const prep = await preprocessForOcr(loaded.buffer, loaded.width, loaded.height, isBlank);
        processedWidth = prep.processedWidth;
        processedHeight = prep.processedHeight;
        scaleX = prep.scaleX;
        scaleY = prep.scaleY;
        const ocrOut = await recognizeProcessedImage(
          prep.processedBuffer,
          loaded.buffer,
          loaded.image_id,
          loaded.page,
          languages,
          prep.scaleX,
          prep.scaleY,
          loaded.width,
          loaded.height
        );
        rawText = ocrOut.result.fullText;
        words = ocrOut.result.words;
        warnings = ocrOut.warnings;
        error = ocrOut.error;
      }

      const qualityStatus: OCRSourceResult['quality_status'] = block && !useEmbeddedOnly
        ? 'REUPLOAD_REQUIRED'
        : quality.warnings.length > 0 || useEmbeddedOnly
          ? 'WARNING'
          : 'ACCEPTABLE';

      const contentSha = crypto.createHash('sha256').update(p.buffer).digest('hex');
      const source: OCRSourceResult = {
        source_id: loaded.image_id,
        side,
        filename: loaded.filename,
        content_sha256: contentSha,
        page: loaded.page,
        original_width: loaded.width,
        original_height: loaded.height,
        processed_width: processedWidth,
        processed_height: processedHeight,
        rotation_degrees: loaded.orientation_angle,
        scale_x: scaleX,
        scale_y: scaleY,
        auto_rotation_degrees: 0,
        orientation_confidence: null,
        skew_degrees: 0,
        quality,
        quality_status: qualityStatus,
        raw_text: rawText,
        words,
        warnings,
        error,
      };
      if (embedded?.text.trim()) {
        source.embedded_pdf_text = embedded.text;
        source.embedded_pdf_words = embedded.words;
        if (!useEmbeddedOnly) {
          source.warnings.push(
            'Original embedded PDF text was extracted separately from image OCR. PDF text has no OCR confidence score; verify against visible label.'
          );
        }
      }
      sources.push(source);
    }

    // Fallback: a page browser-rendered to nothing (blank render, e.g.
    // JPEG2000/JBIG2 art the browser could not decode) with no usable
    // text layer — render that page on the server and OCR it. Pages are
    // rendered and freed one at a time.
    const needsFallback = (s: OCRSourceResult) =>
      !s.raw_text.trim() && !s.embedded_pdf_text?.trim();
    if (
      input.originalPdf &&
      input.rotationDeg === 0 &&
      sources.slice(sideStart).some(needsFallback)
    ) {
      let fallbackUsed = false;
      try {
        for await (const rendered of renderPdfPages(input.originalPdf)) {
          const idx = sideStart + rendered.page - 1;
          const source = sources[idx];
          if (!source || !needsFallback(source)) continue;
          const loaded = await loadImageBuffer(
            rendered.buffer,
            `server-render_p${source.page}.png`,
            side,
            side,
            0,
            source.page
          );
          loadedPages[idx] = loaded;
          const { report: quality, isBlank } = await assessImageQuality(loaded.buffer, 0);
          const block =
            isBlank || (quality.is_blurry && (quality.is_too_dark || quality.is_too_bright));
          const prep = await preprocessForOcr(loaded.buffer, loaded.width, loaded.height, isBlank);
          source.filename = loaded.filename;
          source.original_width = loaded.width;
          source.original_height = loaded.height;
          source.processed_width = prep.processedWidth;
          source.processed_height = prep.processedHeight;
          source.scale_x = prep.scaleX;
          source.scale_y = prep.scaleY;
          source.quality = quality;
          source.quality_status = block
            ? 'REUPLOAD_REQUIRED'
            : quality.warnings.length > 0
              ? 'WARNING'
              : 'ACCEPTABLE';
          if (!block) {
            const ocrOut = await recognizeProcessedImage(
              prep.processedBuffer,
              loaded.buffer,
              source.source_id,
              source.page,
              languages,
              prep.scaleX,
              prep.scaleY,
              loaded.width,
              loaded.height
            );
            source.raw_text = ocrOut.result.fullText;
            source.words = ocrOut.result.words;
            source.error = ocrOut.error;
            if (ocrOut.warnings.length) source.warnings.push(...ocrOut.warnings);
          }
          if (source.raw_text.trim()) {
            fallbackUsed = true;
            source.warnings.push(
              'Page image sent by the browser was unreadable; this page was rendered on the server from the uploaded PDF.'
            );
          }
        }
      } catch {
        // Keep the original sources; embedded PDF text may still apply.
      }
      // A fallback page changed dimensions; rescale any embedded words
      // against the final page sizes if the PDF also had a text layer.
      if (fallbackUsed && embeddedPages) {
        try {
          const sideSources = sources.slice(sideStart);
          const native = await extractPdfText(
            input.originalPdf,
            side,
            sideSources.map((s) => ({ width: s.original_width, height: s.original_height }))
          );
          for (let i = 0; i < sideSources.length; i++) {
            const page = native[i];
            if (!page?.text.trim()) continue;
            sideSources[i].embedded_pdf_text = page.text;
            sideSources[i].embedded_pdf_words = page.words;
          }
        } catch {
          // Embedded words keep their previous scaling; text still applies.
        }
      }
    }
  }

  const combined = sources
    .map((s) => `${s.raw_text} ${s.embedded_pdf_text ?? ''}`)
    .join(' ')
    .toLowerCase();
  const indicators = [
    'fertilizer',
    'fertiliser',
    'pesticide',
    'ingredient',
    'composition',
    'agriculture',
    'npk',
    'dosage',
    'insecticide',
    'fungicide',
    'herbicide',
    'कीटनाशक',
    'उर्वरक',
    'ಗೊಬ್ಬರ',
    'ಕೀಟನಾಶಕ',
  ];

  const hasReadableText = (s: OCRSourceResult) =>
    Boolean(s.raw_text.trim() || s.embedded_pdf_text?.trim());
  const status: OCRScanResult['status'] = sources.some((s) => Boolean(s.error))
    ? 'ERROR'
    : sources.some(
        (s) =>
          !hasReadableText(s) ||
          (s.quality_status === 'REUPLOAD_REQUIRED' && !s.embedded_pdf_text?.trim())
      )
      ? 'REUPLOAD_REQUIRED'
      : 'OCR_COMPLETE';

  return {
    ocrResult: {
      scan_id: `ocr-${crypto.randomUUID().replace(/-/g, '')}`,
      product_category: category,
      selected_languages: [...languages],
      engine_version: diag.version,
      sources,
      duration_seconds: Math.round(((Date.now() - startMs) / 1000) * 1000) / 1000,
      status,
      agricultural_indicator: indicators.some((k) => combined.includes(k))
        ? 'possible'
        : 'uncertain',
    },
    loadedPages,
  };
}
