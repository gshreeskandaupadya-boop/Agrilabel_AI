import React, { useEffect, useRef } from 'react';
import { BoundingBox, EVIDENCE_UNAVAILABLE_MESSAGE, OCRWord } from '../../shared/types';

interface EvidenceCanvasProps {
  imageId: string | null | undefined;
  boxes?: BoundingBox[];
  words?: OCRWord[];
  thumbnails: Record<string, { dataUrl: string; width: number; height: number }>;
  largeView?: boolean;
  numbered?: boolean;
}

export const EvidenceCanvas: React.FC<EvidenceCanvasProps> = ({
  imageId,
  boxes = [],
  words = [],
  thumbnails,
  largeView = false,
  numbered = true,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const thumb = imageId ? thumbnails[imageId] : undefined;

  const matchedBoxes = boxes.filter(
    (b) => (!imageId || b.image_id === imageId) && b.width > 0 && b.height > 0
  );
  const matchedWords = words.filter((w) => w.width > 0 && w.height > 0);

  useEffect(() => {
    if (!thumb || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const img = new Image();
    img.onload = () => {
      canvas.width = img.width;
      canvas.height = img.height;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0);

      const sx = img.width / Math.max(1, thumb.width);
      const sy = img.height / Math.max(1, thumb.height);

      if (matchedWords.length > 0) {
        ctx.strokeStyle = 'rgba(30, 150, 30, 0.85)';
        ctx.lineWidth = 1.5;
        for (const w of matchedWords) {
          ctx.strokeRect(
            Math.round(w.x * sx),
            Math.round(w.y * sy),
            Math.max(1, Math.round(w.width * sx)),
            Math.max(1, Math.round(w.height * sy))
          );
        }
      }

      matchedBoxes.forEach((box, idx) => {
        const bx = Math.round(box.x * sx);
        const by = Math.round(box.y * sy);
        const bw = Math.max(2, Math.round(box.width * sx));
        const bh = Math.max(2, Math.round(box.height * sy));

        ctx.strokeStyle = '#14782D';
        ctx.lineWidth = 3;
        ctx.strokeRect(bx, by, bw, bh);
        ctx.fillStyle = 'rgba(22, 163, 74, 0.12)';
        ctx.fillRect(bx, by, bw, bh);

        if (numbered) {
          const badgeText = `#${idx + 1}`;
          ctx.font = 'bold 12px sans-serif';
          const tw = ctx.measureText(badgeText).width + 8;
          const badgeY = Math.max(0, by - 18);
          ctx.fillStyle = '#14532D';
          ctx.fillRect(bx, badgeY, tw, 17);
          ctx.fillStyle = '#FFFFFF';
          ctx.fillText(badgeText, bx + 4, badgeY + 13);
        }
      });
    };
    img.src = thumb.dataUrl;
  }, [thumb, matchedBoxes, matchedWords, numbered]);

  if (!imageId || !thumb) {
    return (
      <p className="caption">
        Source image preview unavailable (synthetic demo or reopened summary).
      </p>
    );
  }

  if (matchedBoxes.length === 0 && matchedWords.length === 0) {
    return <div className="alert alert-info">{EVIDENCE_UNAVAILABLE_MESSAGE}</div>;
  }

  return (
    <canvas
      ref={canvasRef}
      style={{
        width: largeView ? '100%' : '340px',
        maxWidth: '100%',
        height: 'auto',
        borderRadius: '10px',
        border: '1px solid var(--agri-border)',
        display: 'block',
        marginTop: '6px',
      }}
    />
  );
};
