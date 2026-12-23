import fs from 'node:fs';
import path from 'node:path';
import {
  FieldStatus,
  LabelScanResult,
  QAResponse,
  ScanApiResponse,
  ScanHistoryEntry,
} from '../shared/types.js';
import { isValidProfileId, profileHistoryFile, touchProfileLastScan } from './profileStore.js';

interface StoredScanRecord {
  entry: ScanHistoryEntry;
  scan: LabelScanResult;
  thumbnails: ScanApiResponse['thumbnails'];
  qaHistory: QAResponse[];
}

const stores = new Map<string, Map<string, StoredScanRecord>>();

function storeKey(profileId?: string): string {
  return profileId && isValidProfileId(profileId) ? `profile:${profileId}` : 'legacy';
}

function historyFile(profileId?: string): string {
  if (profileId && isValidProfileId(profileId)) {
    return profileHistoryFile(profileId);
  }
  return path.join(process.env.AGRILABEL_DATA_DIR || path.resolve('data'), 'history.json');
}

function store(profileId?: string): Map<string, StoredScanRecord> {
  const key = storeKey(profileId);
  const file = historyFile(profileId);
  let loaded = stores.get(key);
  if (!loaded) {
    try {
      loaded = new Map(fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : []);
    } catch {
      loaded = new Map();
    }
    stores.set(key, loaded);
  }
  return loaded;
}

function commit(next: Map<string, StoredScanRecord>, profileId?: string): void {
  const file = historyFile(profileId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify([...next]), { mode: 0o600 });
  fs.renameSync(tmp, file);
  stores.set(storeKey(profileId), next);
}

export function clearHistoryCacheForProfile(profileId: string): void {
  stores.delete(storeKey(profileId));
}

export function computeTopStatus(scan: LabelScanResult): FieldStatus {
  const statuses = new Set(Object.values(scan.fields).map((f) => f.status));
  if (scan.conflicts_detected > 0 || statuses.has(FieldStatus.CONFLICT)) return FieldStatus.CONFLICT;
  if (statuses.has(FieldStatus.UNREADABLE)) return FieldStatus.UNREADABLE;
  if (statuses.has(FieldStatus.AMBIGUOUS)) return FieldStatus.AMBIGUOUS;
  if (statuses.has(FieldStatus.NOT_DETECTED)) return FieldStatus.NOT_DETECTED;
  return FieldStatus.READ_OK;
}

function buildScanSummary(scan: LabelScanResult): string {
  const fields = Object.values(scan.fields);
  const readOkCount = fields.filter((f) => f.status === FieldStatus.READ_OK).length;
  return `${readOkCount} readable details · ${scan.conflicts_detected} conflicts`;
}

export function loadHistoryRecord(id: string, profileId?: string) {
  const record = store(profileId).get(id) ?? null;
  if (!record) return null;
  // Never serve saved photo thumbnails for profile-scoped history.
  if (profileId && isValidProfileId(profileId)) {
    return { ...record, thumbnails: {} };
  }
  return record;
}

export function appendHistoryQa(id: string, qa: QAResponse, profileId?: string) {
  const old = store(profileId).get(id);
  if (!old) return;
  const next = new Map(store(profileId));
  next.set(id, { ...old, qaHistory: [...(old.qaHistory ?? []), qa] });
  commit(next, profileId);
}

export function clearHistoryQa(id: string, profileId?: string) {
  const old = store(profileId).get(id);
  if (!old) return;
  const next = new Map(store(profileId));
  next.set(id, { ...old, qaHistory: [] });
  commit(next, profileId);
}

export function insertScanSummary(
  scan: LabelScanResult,
  thumbnails?: ScanApiResponse['thumbnails'],
  profileId?: string
): ScanHistoryEntry {
  const prodField = scan.fields['product_name'];
  const productName = prodField && prodField.value ? prodField.value : null;
  const summary = buildScanSummary(scan);
  const topStatus = computeTopStatus(scan);

  const entry: ScanHistoryEntry = {
    scan_id: scan.scan_id,
    scan_date: scan.created_at,
    product_name: productName,
    product_category: scan.product_category,
    scan_summary: summary,
    language: scan.language || 'en',
    conflicts_detected: scan.conflicts_detected,
    has_full_report: true,
    top_status: topStatus,
  };

  const isProfileScoped = Boolean(profileId && isValidProfileId(profileId));
  const old = store(profileId).get(scan.scan_id);
  const next = new Map(store(profileId));
  // UI rule: photos are NEVER saved for user profiles.
  const storedThumbnails = isProfileScoped ? {} : (thumbnails ?? old?.thumbnails ?? {});
  next.set(scan.scan_id, {
    entry,
    scan,
    thumbnails: storedThumbnails,
    qaHistory: old?.qaHistory ?? [],
  });
  commit(next, profileId);

  if (isProfileScoped && profileId) {
    touchProfileLastScan(profileId, scan.created_at);
  }
  return entry;
}

export function searchScanHistory(options?: {
  query?: string;
  category?: string;
  datePrefix?: string;
  limit?: number;
  profileId?: string;
}): ScanHistoryEntry[] {
  const cleanQ = (options?.query ?? '').trim().toLowerCase();
  const cleanCat = (options?.category ?? 'all').trim().toLowerCase();
  const cleanDate = (options?.datePrefix ?? '').trim();
  const limit = options?.limit ?? 50;

  const entries = Array.from(store(options?.profileId).values())
    .map((r) => ({
      ...r.entry,
      top_status: r.entry.top_status ?? computeTopStatus(r.scan),
    }))
    .filter((entry) => {
      if (cleanQ && !(entry.product_name ?? '').toLowerCase().includes(cleanQ)) {
        return false;
      }
      if (cleanCat && cleanCat !== 'all' && entry.product_category.toLowerCase() !== cleanCat) {
        return false;
      }
      if (cleanDate && !entry.scan_date.startsWith(cleanDate)) {
        return false;
      }
      return true;
    })
    .sort((a, b) => b.scan_date.localeCompare(a.scan_date));

  return entries.slice(0, limit);
}

export function loadScanById(scanId: string, profileId?: string): LabelScanResult | null {
  return store(profileId).get(scanId)?.scan ?? null;
}

export function deleteScan(scanId: string, profileId?: string): number {
  const next = new Map(store(profileId));
  const deleted = next.delete(scanId);
  if (deleted) {
    commit(next, profileId);
    if (profileId && isValidProfileId(profileId)) {
      const latest = Array.from(next.values())
        .map((r) => r.entry.scan_date)
        .sort((a, b) => b.localeCompare(a))[0] ?? null;
      touchProfileLastScan(profileId, latest);
    }
  }
  return deleted ? 1 : 0;
}

export function deleteAllHistory(profileId?: string): number {
  const count = store(profileId).size;
  commit(new Map(), profileId);
  if (profileId && isValidProfileId(profileId)) {
    touchProfileLastScan(profileId, null);
  }
  return count;
}
