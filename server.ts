import fs from 'node:fs';
import path from 'node:path';
import { loadEnvFile } from 'node:process';
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import { aiHealthSnapshot, testAI } from "./server/aiClient.js";
import { assistScan } from "./server/hybridVision.js";
import { answerWithAI } from "./server/geminiQa.js";
import { createServer as createViteServer } from 'vite';
import {
  LabelScanResult,
  MAX_SCAN_REQUEST_BYTES,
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
import { getOcrDiagnostics, scanOcr, shutdownOcrWorkers, UploadedSideInput } from './server/ocr.js';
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
  syncPush,
  syncPull,
  saveScanTranslations,
} from './server/historyStore.js';
import { TRANSLATABLE_FIELDS, translateLabelTexts } from './server/translate.js';
import {
  createProfile,
  deleteProfile,
  getPublicProfile,
  isValidProfileId,
  updateProfileContact,
  updateProfileDetails,
  updateProfileLanguage,
  updateProfilePin,
  verifyProfileByName,
  verifyProfilePin,
  WRONG_NAME_OR_PIN,
  recoverProfilePin,
  getSecurityQuestionsByNamePhone,
  getSecurityQuestionsForProfile,
  updateProfileSecurityQuestions,
  issueTemporaryPin,
  getProfileTokenVersion,
  profileNeedsCompletionById,
} from './server/profileStore.js';
import {
  authenticateAdmin,
  createAdminUser,
  hasAnyAdmin,
  requireAuth,
  optionalAuth,
  signToken,
} from './server/auth.js';
import { randomUUID } from 'node:crypto';
import {
  listPhotosForScan,
  downloadPhoto,
  deletePhotosForScan,
} from './server/photoStore.js';
import { getDb } from './server/db.js';

if (fs.existsSync('.env')) loadEnvFile('.env');
const PORT = Number(process.env.PORT || 3000);
const HOST = '0.0.0.0';
const CLIENT_ORIGIN = (process.env.CLIENT_ORIGIN || '').trim();
const isProduction = process.env.NODE_ENV === 'production' || process.argv.includes('--production');

// Scans are processed strictly one at a time (plus one waiting) so concurrent
// uploads can never stack multi-hundred-MB pipelines on the free-tier host.
// The waiting request's body is not parsed until its turn, so it does not
// sit in memory here either. Full responses are deliberately not cached:
// retaining OCR words + thumbnails for repeat scans was a memory leak.
let scanSlotsActive = 0;
const scanSlotWaiters: Array<() => void> = [];

function releaseScanSlot(): void {
  const next = scanSlotWaiters.shift();
  if (next) next();
  else scanSlotsActive = Math.max(0, scanSlotsActive - 1);
}

function attachScanSlotRelease(res: express.Response): void {
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    releaseScanSlot();
  };
  res.once('finish', release);
  res.once('close', release);
}

async function scanSlotGate(req: express.Request, res: express.Response, next: express.NextFunction): Promise<void> {
  if (scanSlotsActive < 1) {
    scanSlotsActive += 1;
    attachScanSlotRelease(res);
    return next();
  }
  if (scanSlotWaiters.length >= 1) {
    res.status(503).json({
      error: 'Please wait for the current scan to finish, then try again.',
      code: 'scan_busy',
    });
    return;
  }
  res.setHeader('x-scan-queued', '1');
  await new Promise<void>((resolve) => scanSlotWaiters.push(resolve));
  scanSlotsActive += 1;
  attachScanSlotRelease(res);
  return next();
}

/** Reject oversized multipart bodies by Content-Length before multer buffers them. */
function uploadSizeGate(maxBytes: number) {
  return (req: express.Request, res: express.Response, next: express.NextFunction): void => {
    const declared = Number(req.headers['content-length'] || 0);
    if (declared > maxBytes) {
      res.status(413).json({ error: 'Upload too large. Try again with the same photo.', code: 'too_large' });
      return;
    }
    next();
  };
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: 12,
  },
});

function corsOrigin(): string | boolean {
  if (!CLIENT_ORIGIN) return true; // Dev mode: allow all
  return CLIENT_ORIGIN;
}

// The caller's identity comes only from the signed token, never from a header or body field.
async function resolveProfileScope(req: express.Request): Promise<{ mode: 'guest' | 'profile'; profileId?: string }> {
  const user = req.authUser;
  if (user?.role === 'profile' && isValidProfileId(user.sub) && (await getPublicProfile(user.sub))) {
    return { mode: 'profile', profileId: user.sub };
  }
  return { mode: 'guest' };
}

function ownProfile(req: express.Request, res: express.Response, next: express.NextFunction): void {
  if (req.authUser?.role === 'profile' && req.authUser.sub === req.params.profileId) return next();
  res.status(403).json({ error: 'Sign in to this profile first.' });
}

function adminOnly(req: express.Request, res: express.Response, next: express.NextFunction): void {
  if (req.authUser?.role === 'admin') return next();
  res.status(403).json({ error: 'Admin only.' });
}

async function startServer() {
  // Ensure MongoDB connection on startup
  try {
    await getDb();
    console.log('✓ Connected to MongoDB');
  } catch (err) {
    console.error('✗ MongoDB connection failed:', err);
    process.exit(1);
  }

  // Bootstrap the admin account from the environment on first start:
  // only when ADMIN_USERNAME and an 8+ character ADMIN_PASSWORD are set
  // and no admin exists yet. Values are never logged.
  try {
    const adminUsername = (process.env.ADMIN_USERNAME || '').trim();
    const adminPassword = process.env.ADMIN_PASSWORD || '';
    if (adminUsername && adminPassword.length >= 8 && !(await hasAnyAdmin())) {
      await createAdminUser(adminUsername, adminPassword);
      console.log('✓ Admin account created from environment variables');
    }
  } catch {
    console.error('✗ Admin bootstrap failed (check ADMIN_USERNAME / ADMIN_PASSWORD)');
  }

  const app = express();
  app.set('trust proxy', 1);

  // Simple per-IP rate limit for the public auth endpoints below.
  const ipBuckets = new Map<string, number[]>();
  const rateLimitByIp = (limit: number, windowMs: number) =>
    (req: express.Request, res: express.Response, next: express.NextFunction): void => {
      const ip = req.ip || req.socket.remoteAddress || 'unknown';
      const now = Date.now();
      const key = `${req.path}|${ip}`;
      const hits = (ipBuckets.get(key) ?? []).filter((ts) => now - ts < windowMs);
      if (hits.length >= limit) {
        res.status(429).json({ error: 'Too many attempts. Wait a moment and try again.', code: 'rate_limited' });
        return;
      }
      hits.push(now);
      ipBuckets.set(key, hits);
      if (ipBuckets.size > 5000) {
        for (const [k, v] of ipBuckets) {
          if (!v.some((ts) => now - ts < windowMs)) ipBuckets.delete(k);
        }
      }
      next();
    };

  // CORS — allow only CLIENT_ORIGIN in production, all in dev
  app.use(cors({
    origin: corsOrigin(),
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  }));

  app.use(express.json({ limit: '10mb' }));

  // Serve bundled demo & fixture assets
  app.use('/assets', express.static(path.resolve('public/assets')));

  // ---- Health check ----
  app.get('/api/health', (_req, res) => {
    // Reflects the cached real provider check, not just key presence.
    const ai = aiHealthSnapshot();
    res.json({ status: 'ok', ai_provider: ai.configured ? ai.provider : 'none', ai });
  });

  async function profileToken(profileId: string): Promise<string> {
    return signToken({ sub: profileId, role: 'profile', tv: await getProfileTokenVersion(profileId) });
  }

  // Profiles missing email/phone/security questions (or on a temporary PIN)
  // may only use the profile-update routes until setup is complete.
  async function requireCompleteProfile(req: any, res: any, next: any) {
    if (req.authUser?.role !== 'profile') return next();
    try {
      if (await profileNeedsCompletionById(req.authUser.sub)) {
        return res.status(403).json({ error: 'Finish setting up your profile first.', code: 'completion_required' });
      }
    } catch {
      return res.status(403).json({ error: 'Finish setting up your profile first.', code: 'completion_required' });
    }
    return next();
  }

  // ---- Auth routes (no auth required) ----
  app.post('/api/session/guest', (_req, res) => {
    res.json({ token: signToken({ sub: 'guest-' + randomUUID(), role: 'guest' }) });
  });

  app.post('/api/auth/login', async (req, res) => {
    const { username, password } = req.body || {};
    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password are required.' });
    }
    const result = await authenticateAdmin(username, password);
    if (!result) {
      return res.status(401).json({ error: 'Invalid credentials.' });
    }
    return res.json(result);
  });

  // ---- Profile routes (private: no public profile list; sign in by name + PIN) ----
  app.post('/api/profiles', rateLimitByIp(10, 60_000), async (req, res) => {
    const result = await createProfile({
      name: req.body?.name,
      pin: req.body?.pin,
      email: req.body?.email,
      phone: req.body?.phone,
      language: req.body?.language,
      security_questions: req.body?.security_questions,
    });
    if (!result.ok) {
      return res.status(400).json({ error: result.error, code: result.code });
    }
    return res.status(201).json({
      profile: result.profile,
      token: await profileToken(result.profile.profile_id),
    });
  });

  app.post('/api/profiles/login', rateLimitByIp(15, 60_000), async (req, res) => {
    const name = String(req.body?.name ?? '');
    const result = name.trim()
      ? await verifyProfileByName(name, req.body?.pin)
      : await verifyProfilePin(String(req.body?.profile_id ?? ''), req.body?.pin);
    if (!result.ok) {
      const status =
        result.code === 'locked'
          ? 429
          : result.code === 'not_found' || result.code === 'wrong_pin'
          ? 401
          : 400;
      return res.status(status).json({
        // One unified error so responses never reveal whether a name exists.
        error:
          result.code === 'not_found' || result.code === 'wrong_pin'
            ? WRONG_NAME_OR_PIN
            : result.message,
        code: result.code,
        remaining_attempts: result.remaining_attempts,
        locked_seconds: result.locked_seconds,
      });
    }
    return res.json({
      profile: result.profile,
      token: await profileToken(result.profile.profile_id),
    });
  });

  app.patch('/api/profiles/:profileId/pin', requireAuth, ownProfile, async (req, res) => {
    const profileId = String(req.params.profileId);
    const result = await updateProfilePin(profileId, req.body?.current_pin, req.body?.new_pin);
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
    return res.json({ profile: result.profile, token: await profileToken(profileId) });
  });

  app.patch('/api/profiles/:profileId/language', requireAuth, ownProfile, async (req, res) => {
    const profileId = String(req.params.profileId);
    const updated = await updateProfileLanguage(profileId, req.body?.language);
    if (!updated) {
      return res.status(404).json({ error: 'Profile not found.' });
    }
    return res.json({ profile: updated });
  });

  // Add/correct email/phone after sign-in. The present PIN is required and
  // checked on the server (with the usual attempt limits).
  app.patch('/api/profiles/:profileId/contact', requireAuth, ownProfile, async (req, res) => {
    const profileId = String(req.params.profileId);
    const result = await updateProfileContact(profileId, req.body?.email, req.body?.phone, req.body?.pin ?? req.body?.current_pin);
    if (!result.ok) {
      const status = result.code === 'not_found' ? 404 : result.code === 'locked' ? 429 : result.code === 'wrong_pin' ? 401 : 400;
      return res.status(status).json({ error: result.error, code: result.code, locked_seconds: result.locked_seconds });
    }
    return res.json({ profile: result.profile });
  });

  // Settings: change name/email/phone after entering the current PIN.
  app.patch('/api/profiles/:profileId/details', requireAuth, ownProfile, async (req, res) => {
    const profileId = String(req.params.profileId);
    const result = await updateProfileDetails(profileId, {
      pin: req.body?.pin,
      name: req.body?.name,
      email: req.body?.email,
      phone: req.body?.phone,
      security_questions: req.body?.security_questions,
    });
    if (!result.ok) {
      const status =
        result.code === 'locked'
          ? 429
          : result.code === 'not_found'
          ? 404
          : result.code === 'wrong_pin'
          ? 401
          : 400;
      return res.status(status).json({ error: result.error, code: result.code, locked_seconds: result.locked_seconds });
    }
    return res.json({ profile: result.profile });
  });

  app.get('/api/profiles/:profileId/security-questions', requireAuth, ownProfile, async (req, res) => {
    const profileId = String(req.params.profileId);
    const questions = await getSecurityQuestionsForProfile(profileId);
    if (!questions) return res.status(404).json({ error: 'Security questions are not set for this profile.' });
    return res.json({ questions });
  });

  app.patch('/api/profiles/:profileId/security-questions', requireAuth, ownProfile, async (req, res) => {
    const profileId = String(req.params.profileId);
    const result = await updateProfileSecurityQuestions(profileId, req.body?.pin ?? req.body?.current_pin, req.body?.security_questions);
    if (!result.ok) {
      const status = result.code === 'locked' ? 429 : result.code === 'not_found' ? 404 : result.code === 'wrong_pin' ? 401 : 400;
      return res.status(status).json({ error: result.error, code: result.code, locked_seconds: result.locked_seconds });
    }
    return res.json({ profile: result.profile });
  });

  // Forgot-PIN recovery step 1: name + phone -> security questions (generic errors).
  app.post('/api/auth/recover/start', rateLimitByIp(10, 60_000), async (req, res) => {
    const questions = await getSecurityQuestionsByNamePhone(req.body?.name, req.body?.phone);
    if (!questions) {
      return res.status(401).json({ error: 'Details did not match.', code: 'recovery_mismatch' });
    }
    return res.json({ questions });
  });

  // Forgot-PIN recovery step 2: 2 of 3 answers correct -> new PIN; old sessions signed out.
  app.post('/api/auth/recover', rateLimitByIp(10, 60_000), async (req, res) => {
    const result = await recoverProfilePin({
      name: req.body?.name,
      phone: req.body?.phone,
      answers: req.body?.answers,
      new_pin: req.body?.new_pin,
    });
    if (!result.ok) {
      const status = result.code === 'recover_locked' ? 429 : result.code === 'invalid_pin' ? 400 : 401;
      return res.status(status).json({
        error: result.error,
        code: result.code,
        locked_seconds: result.locked_seconds,
        show_hints: result.show_hints,
        questions: result.questions,
      });
    }
    return res.json({ recovered: true });
  });

  // Admin: issue a 24h temporary PIN (must be changed at next sign-in).
  app.post('/api/admin/profiles/:profileId/temp-pin', requireAuth, adminOnly, async (req, res) => {
    const profileId = String(req.params.profileId);
    const result = await issueTemporaryPin(profileId);
    if (!result.ok) {
      return res.status(result.code === 'not_found' ? 404 : 400).json({ error: result.error, code: result.code });
    }
    return res.json({ pin: result.pin, expires_at: result.expires_at });
  });

  app.delete('/api/profiles/:profileId', requireAuth, ownProfile, async (req, res) => {
    const id = String(req.params.profileId);
    const deleted = await deleteProfile(id);
    await deleteAllHistory(id);
    await clearHistoryCacheForProfile(id);
    if (!deleted) {
      return res.status(404).json({ error: 'Profile not found.' });
    }
    return res.json({ deleted: true });
  });

  // ---- Protected routes (require Bearer token) ----
  app.post('/api/ai/test', requireAuth, adminOnly, async (_req, res) => {
    res.json(await testAI());
  });

  app.get('/api/diagnostics', requireAuth, (_req, res) => {
    const diag = getOcrDiagnostics(['eng', 'hin']);
    res.json(diag);
  });

  app.post('/api/diagnostics/refresh', requireAuth, adminOnly, (_req, res) => {
    const diag = getOcrDiagnostics(['eng', 'hin']);
    res.json(diag);
  });

  app.post('/api/preview', requireAuth, requireCompleteProfile, upload.single('file'), async (req, res) => {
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

  app.post('/api/demo', requireAuth, requireCompleteProfile, (req, res) => {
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
    requireAuth,
    requireCompleteProfile,
    uploadSizeGate(MAX_SCAN_REQUEST_BYTES),
    scanSlotGate,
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

        // Cloud assist runs whenever it is configured on the server; there
        // is no per-scan opt-out any more. (assistScan itself still falls
        // back to the local report and says so if the provider fails.)
        const scope = await resolveProfileScope(req);

        const { ocrResult, loadedPages } = await scanOcr(
          frontInput,
          backInput,
          category,
          ocrLangs
        );

        const thumbnails: Record<string, { dataUrl: string; width: number; height: number }> = {};
        for (const page of loadedPages) {
          thumbnails[page.image_id] = await makeThumbnailDataUrl(
            page.buffer,
            page.width,
            page.height
          );
        }

        try {
          const { report: localReport, isNonAg } = reportFromOcr(ocrResult, language);
          const report = await assistScan(localReport, ocrResult, loadedPages, true);
          const responsePayload: ScanApiResponse = {
            scan_result: report,
            ocr_result: ocrResult,
            thumbnails,
            is_non_agricultural_warning: isNonAg,
          };
          if (scope.mode !== 'guest') {
            await insertScanSummary(report, thumbnails, scope.profileId);
          }
          return res.json(responsePayload);
        } catch (reportErr) {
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
        if (/Please wait for the current scan/i.test(msg)) {
          return res.status(503).json({ error: msg, code: 'scan_busy' });
        }
        return res.status(400).json({ error: msg });
      }
    }
  );

  // Label-value translation (hi/kn). With scan_id, translations are computed
  // for missing translatable fields and saved with the scan so they are not
  // requested again. With texts, arbitrary label texts (Ask answers/quotes)
  // are translated statelessly. Only label text is sent to Gemini.
  app.post('/api/translate', requireAuth, requireCompleteProfile, rateLimitByIp(10, 60_000), async (req, res) => {
    const languageRaw = req.body?.language;
    if (languageRaw !== 'hi' && languageRaw !== 'kn') {
      return res.status(400).json({ error: 'language must be hi or kn.' });
    }
    const language: 'hi' | 'kn' = languageRaw;
    const scanId = typeof req.body?.scan_id === 'string' ? req.body.scan_id : '';
    if (scanId) {
      const scope = await resolveProfileScope(req);
      const scan = await loadScanById(scanId, scope.profileId);
      if (!scan) return res.status(404).json({ error: 'Scan not found.' });
      const existing = scan.translations?.[language] ?? {};
      const wanted: Record<string, string> = {};
      for (const fname of TRANSLATABLE_FIELDS) {
        const value = scan.fields[fname]?.value;
        if (value && !(fname in existing)) wanted[fname] = value;
      }
      const { translations: fresh, failed } = await translateLabelTexts(wanted, language);
      const merged = { ...existing, ...fresh };
      const status: 'ok' | 'partial' | 'unavailable' =
        Object.keys(wanted).length === 0 ? 'ok' : failed.length === 0 ? 'ok' : Object.keys(fresh).length > 0 ? 'partial' : 'unavailable';
      await saveScanTranslations(scanId, scope.profileId, language, merged, status);
      return res.json({ language, translations: merged, unavailable_fields: failed, status });
    }
    const rawTexts = req.body?.texts;
    if (!rawTexts || typeof rawTexts !== 'object' || Array.isArray(rawTexts)) {
      return res.status(400).json({ error: 'Provide scan_id or texts.' });
    }
    const texts: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawTexts).slice(0, 40)) {
      if (typeof v === 'string' && v.trim()) texts[k] = v.slice(0, 4000);
    }
    const { translations, failed } = await translateLabelTexts(texts, language);
    return res.json({ language, translations, unavailable_fields: failed });
  });

  app.post('/api/qa', requireAuth, requireCompleteProfile, async (req, res) => {
    const scope = await resolveProfileScope(req);
    const question = String(req.body?.question ?? '');
    const supplied = req.body?.scan as LabelScanResult | undefined;
    const scanId = String(req.body?.scan_id ?? supplied?.scan_id ?? '');
    const scan =
      (scope.mode !== 'guest' ? await loadScanById(scanId, scope.profileId) : null) ?? supplied;
    const uiLanguage = String(req.body?.ui_language || 'en');
    if (!scan || !scan.scan_id) {
      return res.status(400).json({ error: 'Active scan is required for Q&A.' });
    }
    const answer = await answerWithAI(question, scan, uiLanguage, true);
    if (scope.mode !== 'guest') {
      await appendHistoryQa(scan.scan_id, answer, scope.profileId);
    }
    return res.json(answer);
  });

  app.get('/api/history', requireAuth, requireCompleteProfile, async (req, res) => {
    const scope = await resolveProfileScope(req);
    if (scope.mode === 'guest') {
      return res.json({ entries: [] });
    }
    const query = String(req.query.q ?? '');
    const category = String(req.query.category ?? 'all');
    const datePrefix = String(req.query.date ?? '');
    const entries = await searchScanHistory({
      query,
      category,
      datePrefix,
      limit: 50,
      profileId: scope.profileId,
    });
    return res.json({ entries });
  });

  app.post('/api/history', requireAuth, requireCompleteProfile, async (req, res) => {
    const scope = await resolveProfileScope(req);
    if (scope.mode === 'guest') {
      return res.status(403).json({ error: 'Guest reports are temporary and are not saved.' });
    }
    const scan = req.body?.scan as LabelScanResult | undefined;
    if (!scan || !scan.scan_id) {
      return res.status(400).json({ error: 'Invalid scan payload.' });
    }
    const entry = await insertScanSummary(scan, req.body?.thumbnails, scope.profileId);
    return res.json({ entry });
  });

  app.get('/api/history/:scanId', requireAuth, requireCompleteProfile, async (req, res) => {
    const scope = await resolveProfileScope(req);
    if (scope.mode === 'guest') {
      return res.status(404).json({ error: 'Guest reports are not persisted.' });
    }
    const scanId = String(req.params.scanId);
    const loaded = await loadHistoryRecord(scanId, scope.profileId);
    if (!loaded) {
      return res.status(404).json({ error: 'Saved report data could not be loaded.' });
    }
    return res.json(loaded);
  });

  app.delete('/api/history/:scanId/qa', requireAuth, requireCompleteProfile, async (req, res) => {
    const scope = await resolveProfileScope(req);
    const scanId = String(req.params.scanId);
    if (scope.mode !== 'guest') {
      await clearHistoryQa(scanId, scope.profileId);
    }
    return res.json({ ok: true });
  });

  app.delete('/api/history/:scanId', requireAuth, requireCompleteProfile, async (req, res) => {
    const scope = await resolveProfileScope(req);
    const scanId = String(req.params.scanId);
    if (scope.mode === 'guest') {
      return res.json({ deleted: 0 });
    }
    const deleted = await deleteScan(scanId, scope.profileId);
    // Also delete associated photos from GridFS
    await deletePhotosForScan(scanId);
    return res.json({ deleted });
  });

  app.delete('/api/history', requireAuth, requireCompleteProfile, async (req, res) => {
    const scope = await resolveProfileScope(req);
    if (scope.mode === 'guest') {
      return res.json({ deleted: 0 });
    }
    const deleted = await deleteAllHistory(scope.profileId);
    return res.json({ deleted });
  });

  // ---- Photo routes (require auth) ----
  app.get('/api/photos/:fileId', requireAuth, adminOnly, async (req, res) => {
    const fileId = String(req.params.fileId);
    const photo = await downloadPhoto(fileId);
    if (!photo) {
      return res.status(404).json({ error: 'Photo not found.' });
    }
    res.set('Content-Type', photo.contentType);
    res.set('Content-Disposition', `inline; filename="${photo.filename}"`);
    return res.send(photo.buffer);
  });

  app.get('/api/scans/:scanId/photos', requireAuth, adminOnly, async (req, res) => {
    const scanId = String(req.params.scanId);
    const photos = await listPhotosForScan(scanId);
    return res.json({ photos });
  });

  // ---- Offline sync routes (require auth) ----
  app.post('/api/sync/push', requireAuth, adminOnly, async (req, res) => {
    const { profile_id, scans } = req.body || {};
    if (!profile_id || !Array.isArray(scans)) {
      return res.status(400).json({ error: 'profile_id and scans[] are required.' });
    }
    const result = await syncPush({ profile_id, scans });
    return res.json(result);
  });

  app.get('/api/sync/pull', requireAuth, adminOnly, async (req, res) => {
    const profileId = String(req.query.profile_id ?? '');
    if (!profileId) {
      return res.status(400).json({ error: 'profile_id query parameter is required.' });
    }
    const since = req.query.since ? String(req.query.since) : undefined;
    const records = await syncPull(profileId, since);
    return res.json({ records });
  });

  // ---- SPA fallback ----
  if (isProduction) {
    const distDir = path.resolve('dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('/{*splat}', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    } else {
      // API-only mode (e.g. Render with frontend on Vercel)
      app.get('/', (_req, res) => {
        res.json({ status: 'AgriLabel AI API', version: '1.0.0' });
      });
    }
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  // Error handler
  app.use((err: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (res.headersSent) return next(err);
    if (err instanceof multer.MulterError) {
      return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'Uploaded file exceeds the 15 MB limit.' : err.message });
    }
    return res.status(500).json({ error: 'Request failed. Check the server terminal and retry.' });
  });

  // Release reused OCR workers on shutdown so the process can exit cleanly.
  const shutdownOcr = () => {
    void shutdownOcrWorkers().finally(() => process.exit(0));
  };
  process.once('SIGTERM', shutdownOcr);
  process.once('SIGINT', shutdownOcr);

  app.listen(PORT, HOST, () => {
    console.log(`AgriLabel AI server running on http://${HOST}:${PORT}`);
    if (CLIENT_ORIGIN) {
      console.log(`CORS allowed origin: ${CLIENT_ORIGIN}`);
    } else {
      console.log('CORS: all origins allowed (dev mode)');
    }
  });
}

startServer().catch((err) => {
  console.error('Failed to start AgriLabel AI server:', err);
  process.exit(1);
});
