import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import type { Request, Response, NextFunction } from 'express';
import { getDb, ObjectId } from './db.js';
import { getProfileTokenVersion } from './profileStore.js';

const BCRYPT_ROUNDS = 12;
const JWT_EXPIRES = process.env.JWT_EXPIRES || '24h';

export interface AdminUser {
  _id: ObjectId;
  username: string;
  passwordHash: string;
  role: 'admin';
  createdAt: string;
}

function jwtSecret(): string {
  const s = process.env.JWT_SECRET;
  if (!s) throw new Error('JWT_SECRET is not set');
  return s;
}

export function signToken(payload: { sub: string; role: string; tv?: number }): string {
  return jwt.sign(payload, jwtSecret(), { expiresIn: JWT_EXPIRES } as jwt.SignOptions);
}

export function verifyToken(token: string): { sub: string; role: string; tv?: number } | null {
  try {
    const decoded = jwt.verify(token, jwtSecret()) as { sub: string; role: string; tv?: number };
    return decoded;
  } catch {
    return null;
  }
}

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, BCRYPT_ROUNDS);
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

export async function createAdminUser(username: string, password: string): Promise<AdminUser> {
  const db = await getDb();
  const col = db.collection('admins');
  const existing = await col.findOne({ username });
  if (existing) throw new Error(`Admin "${username}" already exists`);
  const passwordHash = await hashPassword(password);
  const doc = {
    username,
    passwordHash,
    role: 'admin' as const,
    createdAt: new Date().toISOString(),
  };
  const result = await col.insertOne(doc);
  return { _id: result.insertedId, ...doc };
}

export async function hasAnyAdmin(): Promise<boolean> {
  const db = await getDb();
  return (await db.collection('admins').countDocuments({})) > 0;
}

export async function authenticateAdmin(username: string, password: string): Promise<{ token: string; admin: { username: string; role: string } } | null> {
  const db = await getDb();
  const col = db.collection('admins');
  const user = await col.findOne({ username });
  if (!user) return null;
  const ok = await verifyPassword(password, user.passwordHash);
  if (!ok) return null;
  const token = signToken({ sub: String(user._id), role: user.role });
  return { token, admin: { username: user.username, role: user.role } };
}

// Extend Express Request to carry the authenticated user
declare global {
  namespace Express {
    interface Request {
      authUser?: { sub: string; role: string; tv?: number };
    }
  }
}

/**
 * Bearer-token auth middleware.
 * Protects routes that require authentication.
 */
export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const header = req.headers.authorization || '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    res.status(401).json({ error: 'Missing or malformed Authorization header.' });
    return;
  }
  const payload = verifyToken(match[1]);
  if (!payload) {
    res.status(401).json({ error: 'Invalid or expired token.' });
    return;
  }
  // Profile tokens carry a token_version (tv). PIN change/recovery/admin
  // temporary PIN bump it, which signs out every older session at once.
  if (payload.role === 'profile') {
    try {
      const current = await getProfileTokenVersion(payload.sub);
      if ((payload.tv ?? 0) !== current) {
        res.status(401).json({ error: 'Invalid or expired token.' });
        return;
      }
    } catch {
      res.status(401).json({ error: 'Invalid or expired token.' });
      return;
    }
  }
  req.authUser = payload;
  next();
}

/**
 * Optional auth middleware: sets req.authUser if a valid token is present, but does not reject.
 */
export function optionalAuth(req: Request, _res: Response, next: NextFunction): void {
  const header = req.headers.authorization || '';
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (match) {
    const payload = verifyToken(match[1]);
    if (payload) req.authUser = payload;
  }
  next();
}
