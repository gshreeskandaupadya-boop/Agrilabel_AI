import { QualityReport } from '../../shared/types';

/** Blocking photo-quality verdict with localized title/advice. */
export function hasBlockingQuality(
  q: QualityReport | null,
  p: (key: string) => string
): { blocked: boolean; title: string; advice: string } {
  if (!q) return { blocked: false, title: '', advice: '' };
  if (q.is_blurry) {
    return { blocked: true, title: p('scan_quality_blurry_title'), advice: p('scan_quality_blurry_advice') };
  }
  if (q.is_too_dark) {
    return { blocked: true, title: p('scan_quality_dark_title'), advice: p('scan_quality_dark_advice') };
  }
  if (q.is_too_bright) {
    return { blocked: true, title: p('scan_quality_bright_title'), advice: p('scan_quality_bright_advice') };
  }
  if (q.is_low_resolution) {
    return { blocked: true, title: p('scan_quality_small_title'), advice: p('scan_quality_small_advice') };
  }
  return { blocked: false, title: '', advice: '' };
}
