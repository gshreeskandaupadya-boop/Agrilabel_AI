import { MongoClient, Db, GridFSBucket, ObjectId } from 'mongodb';

let _client: MongoClient | null = null;
let _db: Db | null = null;
let _photoBucket: GridFSBucket | null = null;

export async function getDb(): Promise<Db> {
  if (_db) return _db;
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI is not set');
  _client = new MongoClient(uri);
  await _client.connect();
  _db = _client.db();
  return _db;
}

export async function getPhotoBucket(): Promise<GridFSBucket> {
  if (_photoBucket) return _photoBucket;
  const db = await getDb();
  _photoBucket = new GridFSBucket(db, { bucketName: 'photos' });
  return _photoBucket;
}

export async function closeDb(): Promise<void> {
  if (_client) {
    await _client.close();
    _client = null;
    _db = null;
    _photoBucket = null;
  }
}

export { ObjectId };
