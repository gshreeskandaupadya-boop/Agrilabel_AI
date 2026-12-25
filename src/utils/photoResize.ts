import { MAX_IMAGE_LONG_SIDE } from '../../shared/types';

export const PHOTO_JPEG_QUALITY = 0.95;

function loadImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Could not read this photo.'));
    };
    img.src = url;
  });
}

/**
 * Resize + compress a picked photo in the browser before upload:
 * EXIF orientation applied, longest side capped at MAX_IMAGE_LONG_SIDE
 * (never enlarged), re-encoded as JPEG at quality 0.95. Farmers never
 * have to resize or split a file themselves. The decoded source bitmap
 * and canvas are released before returning the small JPEG File.
 */
export async function resizePhotoFile(file: File): Promise<File> {
  if (!file.type.startsWith('image/')) return file;

  let bitmap: ImageBitmap | null = null;
  let img: HTMLImageElement | null = null;
  let objectUrl: string | null = null;
  let width = 0;
  let height = 0;
  try {
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' } as ImageBitmapOptions);
    } catch {
      bitmap = await createImageBitmap(file);
    }
    width = bitmap.width;
    height = bitmap.height;
  } catch {
    img = await loadImageElement(file);
    objectUrl = img.src;
    width = img.naturalWidth;
    height = img.naturalHeight;
  }
  if (!width || !height) {
    bitmap?.close();
    throw new Error('Could not read this photo.');
  }

  const canvas = document.createElement('canvas');
  try {
    const scale = Math.min(1, MAX_IMAGE_LONG_SIDE / Math.max(width, height));
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Could not prepare this photo.');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    if (bitmap) ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    else if (img) ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('Could not compress this photo.'))),
        'image/jpeg',
        PHOTO_JPEG_QUALITY
      );
    });

    const baseName = file.name.replace(/\.[^.]+$/, '') || 'photo';
    return new File([blob], `${baseName}.jpg`, { type: 'image/jpeg' });
  } finally {
    bitmap?.close();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
    canvas.width = 1;
    canvas.height = 1;
  }
}
