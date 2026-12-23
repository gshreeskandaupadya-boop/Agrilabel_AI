import { Readable } from 'node:stream';
import { ObjectId } from 'mongodb';
import { getDb, getPhotoBucket } from './db.js';

export interface StoredPhoto {
  fileId: string;
  filename: string;
  contentType: string;
  size: number;
  scanId: string;
  side: 'front' | 'back';
  page: number;
  uploadedAt: string;
}

/**
 * Upload a photo buffer to GridFS.
 * Returns the stored photo metadata including the GridFS file ID.
 */
export async function uploadPhoto(params: {
  buffer: Buffer;
  filename: string;
  contentType: string;
  scanId: string;
  side: 'front' | 'back';
  page: number;
}): Promise<StoredPhoto> {
  const bucket = await getPhotoBucket();
  const db = await getDb();

  const uploadStream = bucket.openUploadStream(params.filename, {
    metadata: {
      scanId: params.scanId,
      side: params.side,
      page: params.page,
      contentType: params.contentType,
    },
  });

  await new Promise<void>((resolve, reject) => {
    Readable.from(params.buffer).pipe(uploadStream);
    uploadStream.on('finish', () => resolve());
    uploadStream.on('error', (err) => reject(err));
  });

  const fileId = String(uploadStream.id);
  const uploadedAt = new Date().toISOString();

  // Index metadata for fast lookup by scanId
  await db.collection('photos.files').updateOne(
    { _id: uploadStream.id },
    {
      $set: {
        metadata: {
          scanId: params.scanId,
          side: params.side,
          page: params.page,
          uploadedAt,
        },
      },
    }
  );

  // Ensure index exists for scanId lookups
  await db.collection('photos.files').createIndex({ 'metadata.scanId': 1 });

  return {
    fileId,
    filename: params.filename,
    contentType: params.contentType,
    size: params.buffer.length,
    scanId: params.scanId,
    side: params.side,
    page: params.page,
    uploadedAt,
  };
}

/**
 * List photos associated with a given scan ID.
 */
export async function listPhotosForScan(scanId: string): Promise<StoredPhoto[]> {
  const db = await getDb();
  const cursor = db.collection('photos.files').find({ 'metadata.scanId': scanId });
  const files = await cursor.toArray();
  return files.map((f: any) => ({
    fileId: String(f._id),
    filename: f.filename,
    contentType: f.contentType || 'application/octet-stream',
    size: f.length || 0,
    scanId: f.metadata?.scanId || scanId,
    side: f.metadata?.side || 'front',
    page: f.metadata?.page || 1,
    uploadedAt: f.metadata?.uploadedAt || f.uploadDate?.toISOString?.() || '',
  }));
}

/**
 * Download a photo by its GridFS file ID.
 * Returns null if not found.
 */
export async function downloadPhoto(fileId: string): Promise<{ buffer: Buffer; contentType: string; filename: string } | null> {
  const bucket = await getPhotoBucket();
  let oid: ObjectId;
  try {
    oid = new ObjectId(fileId);
  } catch {
    return null;
  }

  const db = await getDb();
  const fileDoc = await db.collection('photos.files').findOne({ _id: oid });
  if (!fileDoc) return null;

  const chunks: Buffer[] = [];
  const downloadStream = bucket.openDownloadStream(oid);

  await new Promise<void>((resolve, reject) => {
    downloadStream.on('data', (chunk: Buffer) => chunks.push(chunk));
    downloadStream.on('end', () => resolve());
    downloadStream.on('error', (err) => reject(err));
  });

  return {
    buffer: Buffer.concat(chunks),
    contentType: (fileDoc as any).contentType || 'image/jpeg',
    filename: (fileDoc as any).filename || 'photo',
  };
}

/**
 * Delete all photos associated with a scan.
 */
export async function deletePhotosForScan(scanId: string): Promise<number> {
  const bucket = await getPhotoBucket();
  const db = await getDb();
  const files = await db.collection('photos.files').find({ 'metadata.scanId': scanId }).toArray();
  let count = 0;
  for (const f of files) {
    await bucket.delete((f as any)._id);
    count++;
  }
  return count;
}
