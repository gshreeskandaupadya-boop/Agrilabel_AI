import {
  FieldStatus,
  LabelScanResult,
  QAResponse,
  ScanApiResponse,
  ScanHistoryEntry,
} from '../shared/types.js';
import { getDb, ObjectId } from './db.js';
import { isValidProfileId, touchProfileLastScan } from './profileStore.js';

interface StoredScanRecord {
  scan_id: string;
  entry: ScanHistoryEntry;
  scan: LabelScanResult;
  thumbnails: ScanApiResponse['thumbnails'];
  qaHistory: QAResponse[];
  profile_id: string | null;
  created_at: string;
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

async function scansCol() {
  const db = await getDb();
  const col = db.collection('scans');
  // Ensure indexes
  await col.createIndex({ scan_id: 1, profile_id: 1 }, { unique: true });
  await col.createIndex({ profile_id: 1 });
  await col.createIndex({ 'entry.scan_date': -1 });
  return col;
}

export async function clearHistoryCacheForProfile(_profileId: string): Promise<void> {
  // No in-memory cache with MongoDB — noop
}

export async function loadHistoryRecord(id: string, profileId?: string) {
  const col = await scansCol();
  const query: Record<string, unknown> = { scan_id: id };
  if (profileId && isValidProfileId(profileId)) {
    query.profile_id = profileId;
  }
  const doc = await col.findOne(query);
  if (!doc) return null;
  const record = doc as any as StoredScanRecord;
  // Never serve saved photo thumbnails for profile-scoped history.
  if (profileId && isValidProfileId(profileId)) {
    return { ...record, thumbnails: {} };
  }
  return record;
}

export async function appendHistoryQa(id: string, qa: QAResponse, profileId?: string): Promise<void> {
  const col = await scansCol();
  const query: Record<string, unknown> = { scan_id: id };
  if (profileId && isValidProfileId(profileId)) {
    query.profile_id = profileId;
  }
  await col.updateOne(query, { $push: { qaHistory: qa } as any });
}

export async function clearHistoryQa(id: string, profileId?: string): Promise<void> {
  const col = await scansCol();
  const query: Record<string, unknown> = { scan_id: id };
  if (profileId && isValidProfileId(profileId)) {
    query.profile_id = profileId;
  }
  await col.updateOne(query, { $set: { qaHistory: [] } });
}

export async function insertScanSummary(
  scan: LabelScanResult,
  thumbnails?: ScanApiResponse['thumbnails'],
  profileId?: string
): Promise<ScanHistoryEntry> {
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
  const col = await scansCol();

  // UI rule: photos are NEVER saved for user profiles.
  const storedThumbnails = isProfileScoped ? {} : (thumbnails ?? {});

  const record: StoredScanRecord = {
    scan_id: scan.scan_id,
    entry,
    scan,
    thumbnails: storedThumbnails,
    qaHistory: [],
    profile_id: profileId || null,
    created_at: new Date().toISOString(),
  };

  // Upsert: replace existing or insert new
  await col.updateOne(
    { scan_id: scan.scan_id, profile_id: record.profile_id },
    { $set: record as any },
    { upsert: true }
  );

  if (isProfileScoped && profileId) {
    await touchProfileLastScan(profileId, scan.created_at);
  }
  return entry;
}

export async function searchScanHistory(options?: {
  query?: string;
  category?: string;
  datePrefix?: string;
  limit?: number;
  profileId?: string;
}): Promise<ScanHistoryEntry[]> {
  const cleanQ = (options?.query ?? '').trim().toLowerCase();
  const cleanCat = (options?.category ?? 'all').trim().toLowerCase();
  const cleanDate = (options?.datePrefix ?? '').trim();
  const limit = options?.limit ?? 50;

  const col = await scansCol();
  const mongoQuery: Record<string, unknown> = {};

  if (options?.profileId && isValidProfileId(options.profileId)) {
    mongoQuery.profile_id = options.profileId;
  }

  if (cleanCat && cleanCat !== 'all') {
    mongoQuery['entry.product_category'] = cleanCat;
  }

  if (cleanDate) {
    mongoQuery['entry.scan_date'] = { $regex: `^${cleanDate.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}` };
  }

  if (cleanQ) {
    // Text search on product_name
    const escaped = cleanQ.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    mongoQuery['entry.product_name'] = { $regex: escaped, $options: 'i' };
  }

  const cursor = col
    .find(mongoQuery)
    .sort({ 'entry.scan_date': -1 })
    .limit(limit);

  const docs = await cursor.toArray();
  const entries = docs.map((d: any) => ({
    ...d.entry,
    top_status: d.entry.top_status ?? computeTopStatus(d.scan),
  }));

  return entries;
}

export async function loadScanById(scanId: string, profileId?: string): Promise<LabelScanResult | null> {
  const col = await scansCol();
  const query: Record<string, unknown> = { scan_id: scanId };
  if (profileId && isValidProfileId(profileId)) {
    query.profile_id = profileId;
  }
  const doc = await col.findOne(query);
  if (!doc) return null;
  return (doc as any).scan ?? null;
}

export async function saveScanTranslations(
  scanId: string,
  profileId: string | undefined,
  language: 'hi' | 'kn',
  translations: Record<string, string>,
  status: 'ok' | 'partial' | 'unavailable'
): Promise<void> {
  const col = await scansCol();
  await col.updateOne(
    { scan_id: scanId, profile_id: profileId ?? null },
    {
      $set: {
        [`scan.translations.${language}`]: translations,
        [`scan.translation_status.${language}`]: status,
      } as any,
    }
  );
}

export async function deleteScan(scanId: string, profileId?: string): Promise<number> {
  const col = await scansCol();
  const query: Record<string, unknown> = { scan_id: scanId };
  if (profileId && isValidProfileId(profileId)) {
    query.profile_id = profileId;
  }
  const result = await col.deleteOne(query);
  if (result.deletedCount > 0 && profileId && isValidProfileId(profileId)) {
    // Update last_scan_at
    const latest = await col.findOne(
      { profile_id: profileId },
      { sort: { 'entry.scan_date': -1 } }
    );
    const latestDate = latest ? (latest as any).entry?.scan_date : null;
    await touchProfileLastScan(profileId, latestDate);
  }
  return result.deletedCount;
}

export async function deleteAllHistory(profileId?: string): Promise<number> {
  const col = await scansCol();
  const query: Record<string, unknown> = {};
  if (profileId && isValidProfileId(profileId)) {
    query.profile_id = profileId;
  }
  const result = await col.deleteMany(query);
  if (profileId && isValidProfileId(profileId)) {
    await touchProfileLastScan(profileId, null);
  }
  return result.deletedCount;
}

// ---- Offline Sync ----

export interface PendingSyncPayload {
  profile_id: string;
  scans: Array<{
    scan: LabelScanResult;
    thumbnails?: ScanApiResponse['thumbnails'];
    photoIds?: string[];
  }>;
}

export async function syncPush(payload: PendingSyncPayload): Promise<{ inserted: number; updated: number }> {
  let inserted = 0;
  let updated = 0;
  for (const item of payload.scans) {
    const existing = await loadScanById(item.scan.scan_id, payload.profile_id);
    await insertScanSummary(item.scan, item.thumbnails, payload.profile_id);
    if (existing) updated++;
    else inserted++;
  }
  return { inserted, updated };
}

export async function syncPull(profileId: string, since?: string): Promise<StoredScanRecord[]> {
  const col = await scansCol();
  const query: Record<string, unknown> = { profile_id: profileId };
  if (since) {
    query['entry.scan_date'] = { $gt: since };
  }
  const cursor = col.find(query).sort({ 'entry.scan_date': -1 }).limit(100);
  const docs = await cursor.toArray();
  return docs as any as StoredScanRecord[];
}
