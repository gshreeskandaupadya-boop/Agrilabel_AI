import sharp from 'sharp';
import {
  MAX_IMAGE_PIXELS,
  MAX_UPLOAD_BYTES,
  QUALITY_THRESHOLDS,
  QualityReport,
} from '../shared/types.js';

// One libvips pipeline at a time keeps peak RSS predictable on the
// free-tier host; scans are already serialised above this layer.
sharp.concurrency(1);

/**
 * Long-side cap used by preprocessForOcr (the baseline OCR working size).
 * Browsers already shrink photos to MAX_IMAGE_LONG_SIDE (3600 px) before
 * upload; direct-API large images are only resized inside OCR
 * preprocessing, transiently, one page at a time.
 */
const SERVER_LOAD_MAX_LONG_SIDE = 3600;

export interface LoadedPageImage {
  image_id: string;
  filename: string;
  side: string;
  page: number;
  width: number;
  height: number;
  orientation_angle: number;
  buffer: Buffer;
}

export interface PreprocessResult {
  processedBuffer: Buffer;
  processedWidth: number;
  processedHeight: number;
  scaleX: number;
  scaleY: number;
  originalWidth: number;
  originalHeight: number;
  isBlank: boolean;
}

export class ImageLoadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImageLoadError';
  }
}

const SUPPORTED_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.bmp',
  '.tif',
  '.tiff',
  '.webp',
]);

function hasImageMagicSignature(data: Buffer): boolean {
  if (data.length < 4) return false;
  // PNG
  if (
    data.length >= 8 &&
    data[0] === 0x89 &&
    data[1] === 0x50 &&
    data[2] === 0x4e &&
    data[3] === 0x47
  ) {
    return true;
  }
  // JPEG
  if (data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) {
    return true;
  }
  // BMP
  if (data[0] === 0x42 && data[1] === 0x4d) {
    return true;
  }
  // TIFF LE / BE
  if (
    (data[0] === 0x49 && data[1] === 0x49 && data[2] === 0x2a && data[3] === 0x00) ||
    (data[0] === 0x4d && data[1] === 0x4d && data[2] === 0x00 && data[3] === 0x2a)
  ) {
    return true;
  }
  // WEBP
  if (
    data.length >= 12 &&
    data.subarray(0, 4).toString('ascii') === 'RIFF' &&
    data.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return true;
  }
  return false;
}

function getExt(filename: string): string {
  const dot = filename.lastIndexOf('.');
  return dot >= 0 ? filename.slice(dot).toLowerCase() : '';
}

export async function loadImageBuffer(
  data: Buffer,
  filename: string,
  imageIdPrefix: string = 'img',
  side: string = 'single',
  manualRotationDeg: number = 0,
  page: number = 1
): Promise<LoadedPageImage> {
  if (!data || data.length === 0) {
    throw new ImageLoadError(`Uploaded file '${filename}' is empty.`);
  }
  if (data.length > MAX_UPLOAD_BYTES) {
    const mb = MAX_UPLOAD_BYTES / (1024 * 1024);
    throw new ImageLoadError(
      `Uploaded file '${filename}' exceeds the ${mb.toFixed(0)} MB safety limit.`
    );
  }
  const ext = getExt(filename);
  if (!SUPPORTED_EXTENSIONS.has(ext)) {
    throw new ImageLoadError(
      `Unsupported file format '${ext || 'unknown'}' for '${filename}'. Supported formats: PNG, JPG, JPEG, BMP, TIFF, WEBP, PDF.`
    );
  }
  if (!hasImageMagicSignature(data)) {
    throw new ImageLoadError(
      `File '${filename}' does not match a valid PNG, JPG, BMP, TIFF, or WEBP image signature.`
    );
  }

  try {
    const meta = await sharp(data, { limitInputPixels: MAX_IMAGE_PIXELS }).metadata();
    const wRaw = meta.width ?? 0;
    const hRaw = meta.height ?? 0;
    if (wRaw <= 0 || hRaw <= 0 || wRaw * hRaw > MAX_IMAGE_PIXELS) {
      throw new ImageLoadError(
        `Image '${filename}' dimensions (${wRaw}x${hRaw}) exceed safe processing limits.`
      );
    }

    // Apply EXIF auto-orientation and optional manual quarter-turn rotation,
    // then re-encode losslessly as PNG. No resize here on purpose: browsers
    // already cap uploads (photos and PDF renders at 2500 px long side),
    // and resizing/re-encoding differently changed small-print OCR results
    // (lost tokens, lower confidences). Resolution normalisation for OCR
    // happens once, in preprocessForOcr, exactly as before.
    const normManual = ((manualRotationDeg % 360) + 360) % 360;
    let pipeline = sharp(data, { limitInputPixels: MAX_IMAGE_PIXELS }).autoOrient();
    if (normManual !== 0) {
      pipeline = pipeline.rotate(normManual);
    }

    const rotatedBuf = await pipeline.png().toBuffer();
    const outMeta = await sharp(rotatedBuf).metadata();
    const width = outMeta.width ?? wRaw;
    const height = outMeta.height ?? hRaw;
    if (width <= 0 || height <= 0) {
      throw new ImageLoadError(`Image '${filename}' has zero dimensions.`);
    }

    return {
      image_id: `${imageIdPrefix}_p${page}`,
      filename,
      side,
      page,
      width,
      height,
      orientation_angle: normManual,
      buffer: rotatedBuf,
    };
  } catch (err) {
    if (err instanceof ImageLoadError) throw err;
    throw new ImageLoadError(
      `Could not read image '${filename}'. Please upload a valid PNG, JPG, WEBP, BMP, TIFF, or PDF file.`
    );
  }
}

export async function assessImageQuality(
  imageBuffer: Buffer,
  orientationAngle: number = 0
): Promise<{ report: QualityReport; isBlank: boolean }> {
  const { data: gray, info } = await sharp(imageBuffer)
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const width = info.width;
  const height = info.height;
  const n = width * height;
  if (n === 0) {
    throw new Error('Cannot assess quality of an empty image.');
  }

  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += gray[i];
  }
  const meanBrightness = sum / n;

  let sqDiffSum = 0;
  for (let i = 0; i < n; i++) {
    const d = gray[i] - meanBrightness;
    sqDiffSum += d * d;
  }
  const contrastStd = Math.sqrt(sqDiffSum / n);
  const isBlank = contrastStd < 4.0;

  // 4-neighbor Laplacian variance (equivalent to cv2.Laplacian(gray, CV_64F).var())
  let lapSum = 0;
  let lapSqSum = 0;
  let lapCount = 0;
  if (width >= 3 && height >= 3) {
    for (let y = 1; y < height - 1; y++) {
      const rowOffset = y * width;
      for (let x = 1; x < width - 1; x++) {
        const idx = rowOffset + x;
        const lap =
          gray[idx - width] +
          gray[idx + width] +
          gray[idx - 1] +
          gray[idx + 1] -
          4 * gray[idx];
        lapSum += lap;
        lapSqSum += lap * lap;
        lapCount++;
      }
    }
  }
  const lapMean = lapCount > 0 ? lapSum / lapCount : 0;
  const blurScore =
    lapCount > 0 ? Math.max(0, lapSqSum / lapCount - lapMean * lapMean) : 0;

  // Glare heuristic
  let glareRatio = 0;
  if (contrastStd >= 12.0) {
    let saturated = 0;
    const lumaMin = QUALITY_THRESHOLDS.glare_pixel_luma_min;
    for (let i = 0; i < n; i++) {
      if (gray[i] >= lumaMin) saturated++;
    }
    glareRatio = saturated / n;
  }

  // Edge cropping heuristic using gradient magnitude near 4px border
  let possibleCrop = false;
  if (height >= 40 && width >= 40) {
    const border = 4;
    const gradThreshold = 90;
    let topHits = 0;
    let bottomHits = 0;
    let leftHits = 0;
    let rightHits = 0;

    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const idx = y * width + x;
        const gx = Math.abs(gray[idx + 1] - gray[idx - 1]);
        const gy = Math.abs(gray[idx + width] - gray[idx - width]);
        if (gx + gy > gradThreshold) {
          if (y < border) topHits++;
          if (y >= height - border) bottomHits++;
          if (x < border) leftHits++;
          if (x >= width - border) rightHits++;
        }
      }
    }

    const sidesTouching = [
      [topHits, width],
      [bottomHits, width],
      [leftHits, height],
      [rightHits, height],
    ].filter(([hits, len]) => hits > Math.max(8, Math.floor(len * 0.08))).length;
    possibleCrop = sidesTouching >= 2;
  }

  const isLowRes =
    width < QUALITY_THRESHOLDS.min_width_px ||
    height < QUALITY_THRESHOLDS.min_height_px;
  const isBlurry = blurScore < QUALITY_THRESHOLDS.blur_laplacian_var_min;
  const isTooDark = meanBrightness < QUALITY_THRESHOLDS.darkness_mean_luma_min;
  // A white paper background alone is not overexposure. Require weak contrast
  // or weak edges as corroborating evidence of a washed-out image.
  const isTooBright = meanBrightness > QUALITY_THRESHOLDS.brightness_mean_luma_max &&
    (contrastStd < QUALITY_THRESHOLDS.low_contrast_std_max || isBlurry);
  const isLowContrast = contrastStd < QUALITY_THRESHOLDS.low_contrast_std_max;
  const possibleGlare =
    !isTooBright && glareRatio > QUALITY_THRESHOLDS.glare_area_ratio_max && glareRatio < 0.85;

  const warnings: string[] = [];
  if (isLowRes) {
    warnings.push(
      `Confirmed size check: Low image resolution (${width}x${height}px; recommended >= ${QUALITY_THRESHOLDS.min_width_px}x${QUALITY_THRESHOLDS.min_height_px}px). Small text may be unreadable.`
    );
  }
  if (isBlurry) {
    warnings.push(
      `Heuristic check: Image appears blurry (Laplacian variance=${blurScore.toFixed(1)} < ${QUALITY_THRESHOLDS.blur_laplacian_var_min}). Retake a steady, focused photo.`
    );
  }
  if (isTooDark) {
    warnings.push(
      `Heuristic check: Image appears too dark (mean brightness=${meanBrightness.toFixed(1)} < ${QUALITY_THRESHOLDS.darkness_mean_luma_min}). Move to brighter, even lighting.`
    );
  }
  if (isTooBright) {
    warnings.push(
      `Heuristic check: Image appears overexposed/blank (mean brightness=${meanBrightness.toFixed(1)} > ${QUALITY_THRESHOLDS.brightness_mean_luma_max}). Reduce direct light or retake.`
    );
  }
  if (isLowContrast) {
    warnings.push(
      'Heuristic warning: low contrast may make text difficult to read. Retake in even light.'
    );
  }
  if (possibleGlare) {
    warnings.push(
      `Heuristic warning: Possible glare or bright reflection detected (${(glareRatio * 100).toFixed(0)}% bright area). Tilt the bottle slightly to remove reflections if text looks washed out.`
    );
  }
  if (possibleCrop) {
    warnings.push(
      'Heuristic warning: Label edges may be cropped (text/lines touch multiple image borders). Step back slightly so the entire label fits inside the frame.'
    );
  }
  if (orientationAngle !== 0) {
    warnings.push(
      `Image was rotated by ${orientationAngle} degrees before analysis.`
    );
  }

  return {
    isBlank,
    report: {
      width,
      height,
      blur_score: Math.round(blurScore * 100) / 100,
      mean_brightness: Math.round(meanBrightness * 100) / 100,
      is_blurry: isBlurry,
      is_too_dark: isTooDark,
      is_too_bright: isTooBright,
      is_low_resolution: isLowRes,
      is_low_contrast: isLowContrast,
      possible_glare: possibleGlare,
      possible_crop: possibleCrop,
      contrast_std: Math.round(contrastStd * 100) / 100,
      glare_ratio: Math.round(glareRatio * 10000) / 10000,
      orientation_angle: orientationAngle,
      warnings,
      preliminary_note:
        'Quality thresholds are preliminary and may not catch glossy, curved, or partially occluded labels.',
    },
  };
}

export async function preprocessForOcr(
  imageBuffer: Buffer,
  origWidth: number,
  origHeight: number,
  isBlank: boolean
): Promise<PreprocessResult> {
  const maxDim = Math.max(origWidth, origHeight);
  let targetW = origWidth;
  let targetH = origHeight;

  if (maxDim < 1000) {
    targetW = Math.round(origWidth * 2);
    targetH = Math.round(origHeight * 2);
  } else if (maxDim > SERVER_LOAD_MAX_LONG_SIDE) {
    const scale = SERVER_LOAD_MAX_LONG_SIDE / maxDim;
    targetW = Math.max(1, Math.round(origWidth * scale));
    targetH = Math.max(1, Math.round(origHeight * scale));
  }

  let pipe = sharp(imageBuffer).greyscale();
  if (targetW !== origWidth || targetH !== origHeight) {
    pipe = pipe.resize(targetW, targetH, { kernel: sharp.kernel.cubic });
  }
  const processedBuffer = await pipe
    .normalize()
    .sharpen({ sigma: 1.0 })
    .png()
    .toBuffer();

  const meta = await sharp(processedBuffer).metadata();
  const pw = meta.width ?? targetW;
  const ph = meta.height ?? targetH;

  return {
    processedBuffer,
    processedWidth: pw,
    processedHeight: ph,
    scaleX: pw / Math.max(1, origWidth),
    scaleY: ph / Math.max(1, origHeight),
    originalWidth: origWidth,
    originalHeight: origHeight,
    isBlank,
  };
}

export async function makeThumbnailDataUrl(
  imageBuffer: Buffer,
  origWidth: number,
  origHeight: number
): Promise<{ dataUrl: string; width: number; height: number }> {
  const scale = Math.min(1.0, 900.0 / Math.max(1, origWidth, origHeight));
  const thumbW = Math.max(1, Math.round(origWidth * scale));
  const thumbH = Math.max(1, Math.round(origHeight * scale));

  const buf = await sharp(imageBuffer)
    .resize(thumbW, thumbH)
    .jpeg({ quality: 86 })
    .toBuffer();

  return {
    dataUrl: `data:image/jpeg;base64,${buf.toString('base64')}`,
    width: origWidth,
    height: origHeight,
  };
}
