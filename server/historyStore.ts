import fs from 'node:fs';
import path from 'node:path';
import { FieldStatus, LabelScanResult, ScanHistoryEntry, QAResponse, ScanApiResponse } from '../shared/types.js';

interface StoredScanRecord {
  entry: ScanHistoryEntry;
  scan: LabelScanResult;
  thumbnails: ScanApiResponse["thumbnails"];
  qaHistory: QAResponse[];
}

let historyStore: Map<string, StoredScanRecord>;
function store() {
  if (!historyStore) {
    const file = historyFile();
    historyStore = new Map(fs.existsSync(file) ? JSON.parse(fs.readFileSync(file,'utf8')) : []);
  }
  return historyStore;
}
function historyFile(){return path.join(process.env.AGRILABEL_DATA_DIR || path.resolve('data'),'history.json');}
function commit(next: Map<string,StoredScanRecord>){
  const file=historyFile();
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file+'.tmp',JSON.stringify([...next]),{mode:0o600});
  fs.renameSync(file+'.tmp',file);
  historyStore=next;
}
export function loadHistoryRecord(id:string){return store().get(id)??null;}
export function appendHistoryQa(id:string,qa:QAResponse){
  const old=store().get(id);if(!old)return;
  const next=new Map(store());next.set(id,{...old,qaHistory:[...(old.qaHistory??[]),qa]});commit(next);
}
export function clearHistoryQa(id:string){
  const old=store().get(id);if(!old)return;
  const next=new Map(store());next.set(id,{...old,qaHistory:[]});commit(next);
}

function buildScanSummary(scan: LabelScanResult): string {
  const fields = Object.values(scan.fields);
  const readOkCount = fields.filter((f) => f.status === FieldStatus.READ_OK).length;
  return `${readOkCount} readable details · ${scan.conflicts_detected} conflicts`;
}

export function insertScanSummary(scan: LabelScanResult, thumbnails?: ScanApiResponse["thumbnails"]): ScanHistoryEntry {
  const prodField = scan.fields['product_name'];
  const productName = prodField && prodField.value ? prodField.value : null;
  const summary = buildScanSummary(scan);

  const entry: ScanHistoryEntry = {
    scan_id: scan.scan_id,
    scan_date: scan.created_at,
    product_name: productName,
    product_category: scan.product_category,
    scan_summary: summary,
    language: scan.language || 'en',
    conflicts_detected: scan.conflicts_detected,
    has_full_report: true,
  };

  const old=store().get(scan.scan_id);
  const next=new Map(store());
  next.set(scan.scan_id,{entry,scan,thumbnails:thumbnails??old?.thumbnails??{},qaHistory:old?.qaHistory??[]});
  commit(next);
  return entry;
}

export function searchScanHistory(options?: {
  query?: string;
  category?: string;
  datePrefix?: string;
  limit?: number;
}): ScanHistoryEntry[] {
  const cleanQ = (options?.query ?? '').trim().toLowerCase();
  const cleanCat = (options?.category ?? 'all').trim().toLowerCase();
  const cleanDate = (options?.datePrefix ?? '').trim();
  const limit = options?.limit ?? 50;

  const entries = Array.from(store().values())
    .map((r) => r.entry)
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

export function loadScanById(scanId: string): LabelScanResult | null {
  return store().get(scanId)?.scan ?? null;
}

export function deleteScan(scanId: string): number {
  const next=new Map(store()); const deleted=next.delete(scanId); if(deleted)commit(next); return deleted?1:0;
}

export function deleteAllHistory(): number {
  const count=store().size;
  commit(new Map());
  return count;
}
