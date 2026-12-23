import fs from 'node:fs';
import path from 'node:path';
import { loadEnvFile } from 'node:process';
import express from 'express';
import multer from 'multer';
import { aiStatus, testAI } from "./server/aiClient.js";
import { assistScan } from "./server/hybridVision.js";
import { answerWithAI } from "./server/openaiQa.js";
import { createServer as createViteServer } from 'vite';
import {
  LabelScanResult,
  MAX_UPLOAD_BYTES,
  ProductCategory,
  ScanApiResponse,
} from './shared/types.js';
import {
  assessImageQuality,
  ImageLoadError,
  loadImageBuffer,
  makeThumbnailDataUrl,
} from './server/imageQuality.js';
import { buildScanKey, getOcrDiagnostics, scanOcr, UploadedSideInput } from './server/ocr.js';
import { reportFromOcr, syntheticDemo } from './server/pipeline.js';
import { answerLabelQuestion } from './server/qa.js';
import {
  clearHistoryCacheForProfile,
  deleteAllHistory,
  deleteScan,
  insertScanSummary,
  loadScanById,
  loadHistoryRecord,
  appendHistoryQa,
  clearHistoryQa,
  searchScanHistory,
} from './server/historyStore.js';
import {
  createProfile,
  deleteProfile,
  getPublicProfile,
  isValidProfileId,
  listProfiles,
  updateProfileLanguage,
  updateProfilePin,
  verifyProfilePin,
} from './server/profileStore.js';

if (fs.existsSync('.env')) loadEnvFile('.env');
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1';
const isProduction = process.env.NODE_ENV === 'production' || process.argv.includes('--production');

function resolveProfileScope(req: express.Request): { mode: 'guest' | 'profile' | 'legacy'; profileId?: string } {
  const raw = String(req.headers['x-profile-id'] ?? req.query.profile_id ?? req.body?.profile_id ?? '').trim();
  if (!raw) return { mode: 'legacy' };
  if (raw === 'guest') return { mode: 'guest' };
  if (isValidProfileId(raw) && getPublicProfile(raw)) {
    return { mode: 'profile', profileId: raw };
  }
  return { mode: 'guest' };
}

// Session OCR cache keyed by SHA-256 of inputs, settings, and rotations
const ocrSessionCache = new Map<string, ScanApiResponse>();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: 12,
  },
});

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));

  // Serve bundled demo & fixture assets
  app.use('/assets', express.static(path.resolve('public/assets')));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', ai_provider: aiStatus().enabled ? aiStatus().provider : 'none', ai: aiStatus() });
  });

  // ---- Local device profiles (PIN-separated, no internet/email/phone) ----
  app.get('/api/profiles', (_req, res) => {
    return res.json({ profiles: listProfiles() });
  });

  app.post('/api/profiles', (req, res) => {
    const result = createProfile({
      name: req.body?.name,
      pin: req.body?.pin,
      language: req.body?.language,
    });
    if (!result.ok) {
      return res.status(400).json({ error: result.error });
    }
    return res.status(201).json({ profile: result.profile });
  });

  app.post('/api/profiles/login', (req, res) => {
    const profileId = String(req.body?.profile_id ?? '');
    const result = verifyProfilePin(profileId, req.body?.pin);
    if (!result.ok) {
      const status =
        result.code === 'locked'
          ? 429
          : result.code === 'not_found'
          ? 404
          : result.code === 'wrong_pin'
          ? 401
          : 400;
      return res.status(status).json({
        error: result.message,
        code: result.code,
        remaining_attempts: result.remaining_attempts,
        locked_seconds: result.locked_seconds,
      });
    }
    return res.json({ profile: result.profile });
  });

  app.patch('/api/profiles/:profileId/pin', (req, res) => {
    const result = updateProfilePin(req.params.profileId, req.body?.current_pin, req.body?.new_pin);
    if (!result.ok) {
      const status =
        result.code === 'locked'
          ? 429
          : result.code === 'not_found'
          ? 404
          : result.code === 'wrong_pin'
          ? 401
          : 400;
      return res.status(status).json({
        error: result.message,
        code: result.code,
        remaining_attempts: result.remaining_attempts,
        locked_seconds: result.locked_seconds,
      });
    }
    return res.json({ profile: result.profile });
  });

  app.patch('/api/profiles/:profileId/language', (req, res) => {
    const updated = updateProfileLanguage(req.params.profileId, req.body?.language);
    if (!updated) {
      return res.status(404).json({ error: 'Profile not found.' });
    }
    return res.json({ profile: updated });
  });

  app.delete('/api/profiles/:profileId', (req, res) => {
    const id = req.params.profileId;
    const deleted = deleteProfile(id);
    clearHistoryCacheForProfile(id);
    if (!deleted) {
      return res.status(404).json({ error: 'Profile not found.' });
    }
    return res.json({ deleted: true });
  });

  app.post('/api/ai/test',async (_req,res)=>{res.json(await testAI());});

  app.get('/api/diagnostics', (_req, res) => {
    const diag = getOcrDiagnostics(['eng', 'hin', 'kan']);
    res.json(diag);
  });

  app.post('/api/diagnostics/refresh', (_req, res) => {
    const diag = getOcrDiagnostics(['eng', 'hin', 'kan']);
    res.json(diag);
  });

  app.post('/api/preview', upload.single('file'), async (req, res) => {
    try {
      const file = req.file;
      if (!file) {
        return res.status(400).json({ error: 'No file provided for preview.' });
      }
      const rotationDeg = Number(req.body.rotation_deg || 0);
      const loaded = await loadImageBuffer(
        file.buffer,
        file.originalname,
        'preview',
        'preview',
        rotationDeg,
        1
      );
      const { report } = await assessImageQuality(loaded.buffer, loaded.orientation_angle);
      const thumb = await makeThumbnailDataUrl(loaded.buffer, loaded.width, loaded.height);
      return res.json({
        thumbnailDataUrl: thumb.dataUrl,
        dimensions: `${loaded.width} × ${loaded.height} px`,
        sizeKb: Math.round((file.size / 1024) * 10) / 10,
        quality: report,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Cannot preview file.';
      return res.status(400).json({ error: msg });
    }
  });

  app.post('/api/demo', (req, res) => {
    const categoryRaw = String(req.body?.category || 'pesticide').toLowerCase();
    const category =
      categoryRaw === 'fertilizer' ? ProductCategory.FERTILIZER : ProductCategory.PESTICIDE;
    const language = String(req.body?.language || 'en');
    const variant = req.body?.variant === 'rich_mock' ? 'rich_mock' : 'educational';

    const scanResult = syntheticDemo(category, language, variant);
    const response: ScanApiResponse = {
      scan_result: scanResult,
      ocr_result: null,
      thumbnails: {},
      is_non_agricultural_warning: false,
    };
    return res.json(response);
  });

  app.post(
    '/api/scan',
    upload.fields([
      { name: 'front_files', maxCount: 5 },
      { name: 'back_files', maxCount: 5 },
      { name: 'front_pdf', maxCount: 1 },
      { name: 'back_pdf', maxCount: 1 },
    ]),
    async (req, res) => {
      try {
        const files = req.files as Record<string, Express.Multer.File[]> | undefined;
        const frontFiles = files?.front_files ?? [];
        const backFiles = files?.back_files ?? [];

        if (!frontFiles.length) {
          return res.status(400).json({ error: 'Front label upload is required.' });
        }

        const categoryRaw = String(req.body.category || 'pesticide').toLowerCase();
        const category =
          categoryRaw === 'fertilizer'
            ? ProductCategory.FERTILIZER
            : ProductCategory.PESTICIDE;
        const language = String(req.body.language || 'en');
        const ocrLangsRaw = String(req.body.ocr_langs || 'eng');
        const ocrLangs = ocrLangsRaw
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);
        const frontRot = Number(req.body.front_rot || 0);
        const backRot = Number(req.body.back_rot || 0);
        if (![frontRot, backRot].every((rot) => [0, 90, 180, 270].includes(rot))) {
          return res.status(400).json({ error: 'Rotation must be 0, 90, 180 or 270 degrees.' });
        }

        const frontInput: UploadedSideInput = {
          rotationDeg: frontRot,
          originalPdf: files?.front_pdf?.[0]?.buffer,
          pages: frontFiles.map((f, idx) => ({
            buffer: f.buffer,
            filename: f.originalname,
            page: idx + 1,
          })),
        };
        const backInput: UploadedSideInput | null = backFiles.length
          ? {
              rotationDeg: backRot,
              originalPdf: files?.back_pdf?.[0]?.buffer,
              pages: backFiles.map((f, idx) => ({
                buffer: f.buffer,
                filename: f.originalname,
                page: idx + 1,
              })),
            }
          : null;

        const diag = getOcrDiagnostics(['eng', 'hin', 'kan']);
        const useAI=String(req.body.use_ai??"true")!=="false";
        const cacheKey = buildScanKey(
          frontInput,
          backInput,
          category,
          ocrLangs,
          [frontRot, backRot],
          diag.version
        )+JSON.stringify({useAI,...aiStatus()});

        const scope = resolveProfileScope(req);
        const cached = ocrSessionCache.get(cacheKey);
        if (cached) {
          const updatedScan: LabelScanResult = { ...cached.scan_result, language };
          if (scope.mode !== 'guest') {
            insertScanSummary(updatedScan, cached.thumbnails, scope.profileId);
          }
          return res.json({ ...cached, scan_result: updatedScan });
        }

        const { ocrResult, loadedPages } = await scanOcr(
          frontInput,
          backInput,
          category,
          ocrLangs
        );

        const thumbnails: Record<string, { dataUrl: string; width: number; height: number }> =
          {};
        for (const page of loadedPages) {
          thumbnails[page.image_id] = await makeThumbnailDataUrl(
            page.buffer,
            page.width,
            page.height
          );
        }

        try {
          const { report: localReport, isNonAg } = reportFromOcr(ocrResult, language);
          const report = await assistScan(localReport, ocrResult, loadedPages, useAI);
          const responsePayload: ScanApiResponse = {
            scan_result: report,
            ocr_result: ocrResult,
            thumbnails,
            is_non_agricultural_warning: isNonAg,
          };
          if (scope.mode !== 'guest') {
            insertScanSummary(report, thumbnails, scope.profileId);
          }
          if (report.ai_analysis?.mode !== 'fallback') {
            if (ocrSessionCache.size >= 30) ocrSessionCache.delete(ocrSessionCache.keys().next().value!);
            ocrSessionCache.set(cacheKey, responsePayload);
          }
          return res.json(responsePayload);
        } catch (reportErr) {
          // Return OCR diagnostics alongside the refusal error so the user can inspect why!
          return res.status(422).json({
            error:
              reportErr instanceof Error
                ? reportErr.message
                : 'Could not generate safety report from OCR output.',
            ocr_result: ocrResult,
            thumbnails,
          });
        }
      } catch (err) {
        if (err instanceof ImageLoadError) {
          return res.status(400).json({ error: err.message });
        }
        const msg = err instanceof Error ? err.message : 'Label scan failed.';
        return res.status(400).json({ error: msg });
      }
    }
  );

  app.post('/api/qa', async (req, res) => {
    const scope = resolveProfileScope(req);
    const question = String(req.body?.question ?? '');
    const supplied = req.body?.scan as LabelScanResult | undefined;
    const scanId = String(req.body?.scan_id ?? supplied?.scan_id ?? '');
    const scan =
      (scope.mode !== 'guest' ? loadScanById(scanId, scope.profileId) : null) ?? supplied;
    const uiLanguage = String(req.body?.ui_language || 'en');
    if (!scan || !scan.scan_id) {
      return res.status(400).json({ error: 'Active scan is required for Q&A.' });
    }
    const answer = await answerWithAI(question, scan, uiLanguage, req.body?.use_ai !== false);
    if (scope.mode !== 'guest') {
      appendHistoryQa(scan.scan_id, answer, scope.profileId);
    }
    return res.json(answer);
  });

  app.get('/api/history', (req, res) => {
    const scope = resolveProfileScope(req);
    if (scope.mode === 'guest') {
      return res.json({ entries: [] });
    }
    const query = String(req.query.q ?? '');
    const category = String(req.query.category ?? 'all');
    const datePrefix = String(req.query.date ?? '');
    const entries = searchScanHistory({
      query,
      category,
      datePrefix,
      limit: 50,
      profileId: scope.profileId,
    });
    return res.json({ entries });
  });

  app.post('/api/history', (req, res) => {
    const scope = resolveProfileScope(req);
    if (scope.mode === 'guest') {
      return res.status(403).json({ error: 'Guest reports are temporary and are not saved.' });
    }
    const scan = req.body?.scan as LabelScanResult | undefined;
    if (!scan || !scan.scan_id) {
      return res.status(400).json({ error: 'Invalid scan payload.' });
    }
    const entry = insertScanSummary(scan, req.body?.thumbnails, scope.profileId);
    return res.json({ entry });
  });

  app.get('/api/history/:scanId', (req, res) => {
    const scope = resolveProfileScope(req);
    if (scope.mode === 'guest') {
      return res.status(404).json({ error: 'Guest reports are not persisted.' });
    }
    const loaded = loadHistoryRecord(req.params.scanId, scope.profileId);
    if (!loaded) {
      return res.status(404).json({ error: 'Saved report data could not be loaded.' });
    }
    return res.json(loaded);
  });

  app.delete('/api/history/:scanId/qa', (req, res) => {
    const scope = resolveProfileScope(req);
    if (scope.mode !== 'guest') {
      clearHistoryQa(req.params.scanId, scope.profileId);
    }
    return res.json({ ok: true });
  });

  app.delete('/api/history/:scanId', (req, res) => {
    const scope = resolveProfileScope(req);
    if (scope.mode === 'guest') {
      return res.json({ deleted: 0 });
    }
    const deleted = deleteScan(req.params.scanId, scope.profileId);
    return res.json({ deleted });
  });

  app.delete('/api/history', (req, res) => {
    const scope = resolveProfileScope(req);
    if (scope.mode === 'guest') {
      return res.json({ deleted: 0 });
    }
    const deleted = deleteAllHistory(scope.profileId);
    return res.json({ deleted });
  });

  if (isProduction) {
    const distDir = path.resolve('dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (res.headersSent) return next(err);
    if (err instanceof multer.MulterError) {
      return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'Uploaded file exceeds the 15 MB limit.' : err.message });
    }
    return res.status(500).json({ error: 'Request failed. Check the server terminal and retry.' });
  });
  app.listen(PORT, HOST, () => {
    console.log(`AgriLabel AI server running on http://${HOST}:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start AgriLabel AI server:', err);
  process.exit(1);
});
