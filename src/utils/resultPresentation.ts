import { getPhrase } from '../../shared/phrases.js';
import { DisplayLanguage, FieldStatus, LabelScanResult } from '../../shared/types.js';

/**
 * Exact UI status labels required by the UI specification.
 * Never uses green status badges or words like "verified" / "safe".
 */
export function friendlyStatus(status: FieldStatus): string {
  switch (status) {
    case FieldStatus.READ_OK:
      return 'Read from label';
    case FieldStatus.AMBIGUOUS:
      return 'Unclear, check bottle';
    case FieldStatus.UNREADABLE:
      return 'Could not read';
    case FieldStatus.CONFLICT:
      return 'Front and back differ';
    case FieldStatus.NOT_APPLICABLE:
      return 'Not applicable';
    case FieldStatus.NOT_DETECTED:
    default:
      return 'Not detected by scan';
  }
}

export function statusChipClass(status: FieldStatus): string {
  switch (status) {
    case FieldStatus.CONFLICT:
    case FieldStatus.UNREADABLE:
      return 'chip chip-danger';
    case FieldStatus.AMBIGUOUS:
      return 'chip chip-amber';
    case FieldStatus.READ_OK:
    case FieldStatus.NOT_DETECTED:
    default:
      return 'chip chip-slate';
  }
}

export function statusHelp(status: FieldStatus): string {
  switch (status) {
    case FieldStatus.CONFLICT:
      return 'Two pages say different things. The app does not choose between them. Look at the bottle and ask an agri officer.';
    case FieldStatus.AMBIGUOUS:
      return 'More than one reading, or the words were not clear. Check this detail on the original printed label.';
    case FieldStatus.UNREADABLE:
      return 'Could not read this part clearly. Retake a sharp, evenly lit close-up of the label.';
    case FieldStatus.NOT_APPLICABLE:
      return 'This field is not applicable to the selected category.';
    case FieldStatus.NOT_DETECTED:
      return 'The scan did not find this information. It may still be printed on the label.';
    case FieldStatus.READ_OK:
    default:
      return 'Matches the scanned text. Not independently verified.';
  }
}

export function isSyntheticScan(scan: LabelScanResult | null | undefined): boolean {
  if (!scan) return false;
  return (
    scan.scan_id.startsWith('synthetic-') ||
    scan.scan_id.startsWith('mock-') ||
    scan.warnings.some((w) => /synthetic/i.test(w))
  );
}

export function sourceSideLabel(
  scan: LabelScanResult,
  imageId: string | null | undefined,
  page: number | null | undefined,
  languageCode: DisplayLanguage = 'en'
): string {
  const front = getPhrase('scan_front_title', languageCode);
  const back = getPhrase('scan_back_title', languageCode);
  const pageSuffix = (n: number) =>
    getPhrase('ask_page_suffix', languageCode).replace('{page}', String(n));
  if (isSyntheticScan(scan)) return getPhrase('source_sample_data_no_clip', languageCode);
  if (!imageId) return getPhrase('common_label', languageCode);
  const match = scan.source_images.find((s) => s.image_id === imageId);
  if (!match) {
    if (imageId.includes('back')) return page ? `${back}${pageSuffix(page)}` : back;
    return page ? `${front}${pageSuffix(page)}` : front;
  }
  const sideName = match.side === 'back' ? back : front;
  return scan.source_images.filter((s) => s.side === match.side).length > 1
    ? `${sideName}${pageSuffix(match.page)}`
    : sideName;
}

/**
 * Human-readable printed location for a field value, e.g.
 * "Page 2, right column, under PRECAUTIONS" or "Page 1, bottom, next to
 * Net weight". Uses the server-computed location when present; for old
 * saved scans it derives page/column/vertical from the stored evidence
 * boxes and never invents a heading. Falls back to the page alone, then
 * to the side label, when coordinates are unavailable.
 */
export function fieldLocationText(
  scan: LabelScanResult,
  field: import('../../shared/types').ExtractedField | null | undefined,
  languageCode: DisplayLanguage = 'en'
): string {
  const p = (k: string) => getPhrase(k, languageCode);
  const fillPage = (page: number) => p('loc_page_template').replace('{page}', String(page));
  if (!field) return p('common_label');
  const loc = field.location;
  const boxes = field.bounding_boxes ?? [];
  const page = loc?.page ?? field.source_page ?? boxes[0]?.page ?? null;
  if (!page) return sourceSideLabel(scan, field.source_image_id, field.source_page, languageCode);

  let column = loc?.column;
  let vertical = loc?.vertical;
  if ((!column || !vertical) && boxes.length) {
    const box = boxes[0];
    const dims = scan.source_images.find((s) => s.image_id === box.image_id && s.page === box.page);
    if (dims && dims.width > 0 && dims.height > 0) {
      const cx = (Math.min(...boxes.map((b) => b.x)) + Math.max(...boxes.map((b) => b.x + b.width))) / 2;
      const cy = (Math.min(...boxes.map((b) => b.y)) + Math.max(...boxes.map((b) => b.y + b.height))) / 2;
      if (!column) column = cx / dims.width < 0.38 ? 'left' : cx / dims.width > 0.62 ? 'right' : 'center';
      if (!vertical) vertical = cy / dims.height < 0.34 ? 'top' : cy / dims.height > 0.66 ? 'bottom' : 'middle';
    }
  }

  const parts: string[] = [fillPage(page)];
  const columnText = column === 'left' ? p('loc_left_column') : column === 'right' ? p('loc_right_column') : column === 'center' ? p('loc_center_column') : null;
  const verticalText = vertical === 'top' ? p('loc_top') : vertical === 'bottom' ? p('loc_bottom') : vertical === 'middle' ? p('loc_middle') : null;
  if (loc?.heading) {
    if (loc.relation === 'next_to') {
      if (verticalText) parts.push(verticalText);
      parts.push(p('loc_next_to_template').replace('{heading}', loc.heading));
    } else {
      if (columnText) parts.push(columnText);
      parts.push(p('loc_under_template').replace('{heading}', loc.heading));
    }
  } else {
    if (columnText) parts.push(columnText);
    if (verticalText) parts.push(verticalText);
  }
  return parts.join(', ');
}

export function formatShortDate(iso: string | null | undefined): string {
  if (!iso) return 'No scans yet';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return `Today, ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })}`;
  }
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function formatProfileDate(iso: string | null | undefined): string {
  if (!iso) return 'No scans yet';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 10);
  return `Last scan ${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`;
}

export function buildPdfFilename(scan: LabelScanResult): string {
  const rawName =
    scan.fields.product_name?.value ||
    scan.fields.product_identifier?.value ||
    (scan.product_category === 'fertilizer' ? 'Fertilizer' : 'Pesticide');
  const safe = rawName
    .replace(/\(.*?\)/g, '')
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 32) || 'Label';
  const datePart = (scan.created_at || new Date().toISOString()).slice(0, 10);
  return `AgriLabel_${safe}_${datePart}.pdf`;
}

/** Format only the printed text, without rewriting an instruction or adding advice. */
export function firstAidSections(value: string): { title: string; text: string }[] {
  const rows = value.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const groups: { title: string; text: string }[] = [];
  for (const row of rows) {
    const header = /^first[ -]?aid(?: information| instructions)?\s*:\s*(.*)$/i.exec(row);
    if (header) {
      if (header[1]) groups.push({ title: 'Printed instructions', text: header[1] });
      continue;
    }
    const match = /^(eye(?:s| contact)?|skin(?: contact)?|inhalation|ingestion|if (?:swallowed|inhaled|on skin|in eyes))\s*:\s*(.*)$/i.exec(row);
    if (match) {
      groups.push({ title: match[1][0].toUpperCase() + match[1].slice(1), text: match[2] });
    } else if (groups.length) {
      groups[groups.length - 1].text += ' ' + row;
    } else {
      groups.push({ title: 'Printed instructions', text: row });
    }
  }
  return groups;
}

export function compositionLines(value: string): string[] {
  return value
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^guaranteed analysis\s*:?$/i.test(l))
    .map((l) => l.replace(/\.{3,}[a-z.]*\s*(?=\d+(?:\.\d+)?\s*%)/gi, ' — '));
}
