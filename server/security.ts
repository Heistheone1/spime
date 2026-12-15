import crypto from 'node:crypto';
import path from 'node:path';
import type { Request, Response, NextFunction } from 'express';
import { isProductionRuntime } from './env';

export { rateLimitStore };

const rateLimitStore = {
  ip: new Map<string, { count: number; reset: number }>(),
  account: new Map<string, { count: number; reset: number }>(),
};

const WINDOW_MS = 60_000;
const DEFAULT_LIMIT = 120;
const DEV_LIMIT = 50000;

/** Return the best-available client IP, respecting the reverse proxy. */
function getClientIp(req: Request): string {
  const forwarded = req.header('x-forwarded-for');
  if (forwarded) {
    const candidates = forwarded.split(',').map((s) => s.trim()).filter(Boolean);
    return candidates[0] || req.ip || '127.0.0.1';
  }
  return req.ip || req.socket.remoteAddress || '127.0.0.1';
}

/** Evict expired IP rate-limit entries to prevent unbounded Map growth. */
function evictExpiredIpEntries(now: number): void {
  for (const [ip, entry] of rateLimitStore.ip.entries()) {
    if (now >= entry.reset) {
      rateLimitStore.ip.delete(ip);
    }
  }
}

export function rateLimitMiddleware() {
  return function (req: Request, res: Response, next: NextFunction): void {
    const ip = getClientIp(req);
    const now = Date.now();
    if (now % 10_000 < 100) evictExpiredIpEntries(now);
    const entry = rateLimitStore.ip.get(ip);

    if (!entry || now >= entry.reset) {
      rateLimitStore.ip.set(ip, { count: 1, reset: now + WINDOW_MS });
      next();
      return;
    }

    entry.count += 1;
    const limit = isProductionRuntime() ? DEFAULT_LIMIT : DEV_LIMIT;
    if (entry.count > limit) {
      res.status(429).json({ error: 'Too many requests. Please slow down.' });
      return;
    }
    next();
  };
}

export const UPLOAD_DIR = path.resolve(process.cwd(), 'data', 'uploads');

export function setSessionCookie(res: Response, token: string): void {
  res.cookie('spime_session', token, {
    httpOnly: true,
    secure: isProductionRuntime(),
    maxAge: 30 * 24 * 60 * 60 * 1000,
    sameSite: 'lax',
    path: '/',
  });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie('spime_session', { path: '/' });
}

const SCRYPT_PREFIX = 'scrypt$';
const SCRYPT_SALT_BYTES = 16;
const SCRYPT_KEY_BYTES = 32;

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(SCRYPT_SALT_BYTES).toString('hex');
  const key = crypto.scryptSync(password, salt, SCRYPT_KEY_BYTES);
  return `${SCRYPT_PREFIX}${salt}${key.toString('hex')}`;
}

export function verifyPassword(password: string, hashed: string): boolean {
  if (hashed.startsWith(SCRYPT_PREFIX)) {
    const salt = hashed.substring(SCRYPT_PREFIX.length, SCRYPT_PREFIX.length + SCRYPT_SALT_BYTES * 2);
    const storedKey = hashed.substring(SCRYPT_PREFIX.length + SCRYPT_SALT_BYTES * 2);
    if (
      salt.length !== SCRYPT_SALT_BYTES * 2 ||
      storedKey.length !== SCRYPT_KEY_BYTES * 2 ||
      !/^[0-9a-f]+$/.test(salt) ||
      !/^[0-9a-f]+$/.test(storedKey)
    ) {
      return false;
    }
    const computedKey = crypto.scryptSync(password, salt, SCRYPT_KEY_BYTES);
    const storedBuf = Buffer.from(storedKey, 'hex');
    return computedKey.length === storedBuf.length && crypto.timingSafeEqual(computedKey, storedBuf);
  }
  // Legacy hashes from the original seed format: salt:derived (64-byte scrypt).
  // Existing accounts must keep working after the hashing upgrade; they are
  // re-hashed with the current format on their next successful login.
  const legacyPattern = /^[0-9a-f]{32}:[0-9a-f]{128}$/;
  if (legacyPattern.test(hashed)) {
    const [salt, storedHex] = hashed.split(':');
    const computed = crypto.scryptSync(password, salt, 64);
    return crypto.timingSafeEqual(computed, Buffer.from(storedHex, 'hex'));
  }
  if (hashed.length === 64 && /^[0-9a-f]{64}$/.test(hashed)) {
    const computed = crypto.createHash('sha256').update(password).digest('hex');
    return crypto.timingSafeEqual(Buffer.from(computed), Buffer.from(hashed));
  }
  return false;
}

export function parseCookies(request: Request | import('http').IncomingMessage): Record<string, string> {
  const cookie = request.headers.cookie || '';
  const result: Record<string, string> = {};
  for (const part of cookie.split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const idx = trimmed.indexOf('=');
    if (idx < 0) continue;
    result[trimmed.slice(0, idx).trim()] = trimmed.slice(idx + 1).trim();
  }
  return result;
}

export function generateToken(length = 32): string {
  return crypto.randomBytes(length).toString('hex');
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function resolveSafeUploadPath(storagePath: string): string | null {
  const cleaned = path.basename(storagePath);
  const resolved = path.resolve(UPLOAD_DIR, cleaned);
  if (!resolved.startsWith(UPLOAD_DIR + path.sep) && resolved !== UPLOAD_DIR) {
    return null;
  }
  return resolved;
}

// ── Signed media URLs ────────────────────────────────────────────────────────
// View-once attachments must not be reachable through their permanent asset URL.
// We hand out a short-lived HMAC-signed URL after the viewer has opened the
// attachment, binding the URL to the asset, attachment and authenticated user.
const MEDIA_SIGNING_KEY: Buffer = process.env.MEDIA_SIGNING_SECRET
  ? Buffer.from(process.env.MEDIA_SIGNING_SECRET, 'utf8')
  : crypto.randomBytes(32);

export function signMediaUrl(
  assetId: string,
  attachmentId: string,
  userId: string,
  ttlSeconds = 120
): { url: string; expiresAt: number } {
  const expiresAt = Date.now() + ttlSeconds * 1000;
  const payload = `${assetId}:${attachmentId}:${userId}:${expiresAt}`;
  const signature = crypto.createHmac('sha256', MEDIA_SIGNING_KEY).update(payload).digest('hex');
  return {
    url: `/api/media/${encodeURIComponent(assetId)}?att=${encodeURIComponent(attachmentId)}&exp=${expiresAt}&sig=${signature}`,
    expiresAt,
  };
}

export function verifyMediaSignature(
  assetId: string,
  attachmentId: string,
  userId: string,
  expiresAt: number,
  signature: string
): boolean {
  if (!signature || !Number.isFinite(expiresAt) || expiresAt < Date.now()) return false;
  const payload = `${assetId}:${attachmentId}:${userId}:${expiresAt}`;
  const expected = crypto.createHmac('sha256', MEDIA_SIGNING_KEY).update(payload).digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signature, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
