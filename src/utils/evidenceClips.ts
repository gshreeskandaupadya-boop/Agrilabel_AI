import type { BoundingBox } from '../../shared/types';

export interface EvidenceClipResult {
  dataUrl: string;
  width: number;
  height: number;
  imageId: string;
}

/**
 * Generates an in-memory cropped PNG clip around the given bounding boxes
 * from the active session thumbnail map. Never persists images to disk.
 */
export async function generateEvidenceClip(
  imageId: string | null | undefined,
  boxes: BoundingBox[],
  thumbnails: Record<string, { dataUrl: string; width: number; height: number }>
): Promise<EvidenceClipResult | null> {
  if (!imageId || typeof document === 'undefined') return null;
  const thumb = thumbnails[imageId];
  if (!thumb || !thumb.dataUrl) return null;

  const matched = boxes.filter((b) => b.image_id === imageId && b.width > 0 && b.height > 0);
  if (!matched.length) return null;

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const sx = img.width / Math.max(1, thumb.width);
        const sy = img.height / Math.max(1, thumb.height);

        const minX = Math.min(...matched.map((b) => b.x * sx));
        const minY = Math.min(...matched.map((b) => b.y * sy));
        const maxX = Math.max(...matched.map((b) => (b.x + b.width) * sx));
        const maxY = Math.max(...matched.map((b) => (b.y + b.height) * sy));

        const padX = Math.max(18, Math.round(img.width * 0.04));
        const padY = Math.max(14, Math.round((maxY - minY) * 0.55));

        const cropX = Math.max(0, Math.floor(minX - padX));
        const cropY = Math.max(0, Math.floor(minY - padY));
        const cropR = Math.min(img.width, Math.ceil(maxX + padX));
        const cropB = Math.min(img.height, Math.ceil(maxY + padY));
        const cropW = Math.max(40, cropR - cropX);
        const cropH = Math.max(24, cropB - cropY);

        const canvas = document.createElement('canvas');
        canvas.width = cropW;
        canvas.height = cropH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, cropW, cropH);
        ctx.drawImage(img, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);

        // Evidence highlight box (#16A34A) — never a status chip.
        for (const b of matched) {
          const bx = Math.round(b.x * sx - cropX);
          const by = Math.round(b.y * sy - cropY);
          const bw = Math.max(2, Math.round(b.width * sx));
          const bh = Math.max(2, Math.round(b.height * sy));
          ctx.fillStyle = 'rgba(22, 163, 74, 0.14)';
          ctx.fillRect(bx, by, bw, bh);
          ctx.strokeStyle = '#16A34A';
          ctx.lineWidth = Math.max(2, Math.round(cropH * 0.02));
          ctx.strokeRect(bx, by, bw, bh);
        }

        resolve({
          dataUrl: canvas.toDataURL('image/png'),
          width: cropW,
          height: cropH,
          imageId,
        });
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = thumb.dataUrl;
  });
}

export async function generateClipMapForScan(
  fields: Array<{ fieldName: string; imageId: string | null; boxes: BoundingBox[] }>,
  thumbnails: Record<string, { dataUrl: string; width: number; height: number }>
): Promise<Record<string, EvidenceClipResult>> {
  const result: Record<string, EvidenceClipResult> = {};
  await Promise.all(
    fields.map(async (f) => {
      const clip = await generateEvidenceClip(f.imageId, f.boxes, thumbnails);
      if (clip) result[f.fieldName] = clip;
    })
  );
  return result;
}
