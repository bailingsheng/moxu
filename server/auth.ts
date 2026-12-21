import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';

export const SESSION_COOKIE_NAME = 'moxu_session';
const DEFAULT_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days
const MAX_FAILED_ATTEMPTS = 12;
const LOCK_WINDOW_MS = 5 * 60 * 1000;

export interface WebAuthManager {
  readonly enabled: boolean;
  verifySecret(candidate: string): boolean;
  createSessionValue(nowSec?: number): string;
  verifySessionValue(value: string | undefined, nowSec?: number): boolean;
  isRequestAuthenticated(req: IncomingMessage): boolean;
  buildSetCookieHeader(req: IncomingMessage, value: string, maxAgeSec?: number): string;
  buildClearCookieHeader(req: IncomingMessage): string;
  checkRateLimit(clientKey: string): { allowed: boolean; retryAfterSec?: number };
  recordFailedAttempt(clientKey: string): void;
  clearFailedAttempts(clientKey: string): void;
}

export function parseCookieHeader(header: string | undefined): Record<string, string> {
  const result: Record<string, string> = {};
  if (!header) return result;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(val);
    } catch {
      result[key] = val;
    }
  }
  return result;
}

function sha256Digest(text: string): Buffer {
  return crypto.createHash('sha256').update(text, 'utf8').digest();
}

function timingSafeEqualString(a: string, b: string): boolean {
  return crypto.timingSafeEqual(sha256Digest(a), sha256Digest(b));
}

function isSecureRequest(req: IncomingMessage, cookieSecureMode: string): boolean {
  if (cookieSecureMode === 'true' || cookieSecureMode === '1') return true;
  if (cookieSecureMode === 'false' || cookieSecureMode === '0') return false;
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  if (proto === 'https') return true;
  const socket = req.socket as { encrypted?: boolean } | undefined;
  return Boolean(socket?.encrypted);
}

export function createWebAuthManager(
  configuredSecret: string | undefined,
  options?: { ttlSeconds?: number; cookieSecure?: string }
): WebAuthManager {
  const secret = String(configuredSecret || '').trim();
  const enabled = secret.length > 0;
  const ttlSeconds = options?.ttlSeconds ?? DEFAULT_TTL_SECONDS;
  const cookieSecureMode = String(options?.cookieSecure || 'auto').toLowerCase();
  const signingKey = enabled
    ? crypto.createHash('sha256').update(`moxu-web-session-v1:${secret}`, 'utf8').digest()
    : Buffer.alloc(0);

  const failedByClient = new Map<string, { count: number; resetAt: number }>();

  const signExpiry = (expSec: number): string => {
    return crypto.createHmac('sha256', signingKey).update(String(expSec)).digest('hex');
  };

  const verifySecret = (candidate: string): boolean => {
    if (!enabled) return true;
    const trimmed = String(candidate || '').trim();
    if (!trimmed) return false;
    return timingSafeEqualString(trimmed, secret);
  };

  const createSessionValue = (nowSec = Math.floor(Date.now() / 1000)): string => {
    const expSec = nowSec + ttlSeconds;
    return `${expSec}.${signExpiry(expSec)}`;
  };

  const verifySessionValue = (
    value: string | undefined,
    nowSec = Math.floor(Date.now() / 1000)
  ): boolean => {
    if (!enabled) return true;
    if (!value) return false;
    const dot = value.indexOf('.');
    if (dot <= 0) return false;
    const expStr = value.slice(0, dot);
    const sigHex = value.slice(dot + 1);
    if (!/^\d+$/.test(expStr) || !/^[a-f0-9]{64}$/i.test(sigHex)) return false;
    const expSec = Number(expStr);
    if (!Number.isFinite(expSec) || expSec <= nowSec) return false;
    const expectedHex = signExpiry(expSec);
    return crypto.timingSafeEqual(Buffer.from(sigHex, 'hex'), Buffer.from(expectedHex, 'hex'));
  };

  const isRequestAuthenticated = (req: IncomingMessage): boolean => {
    if (!enabled) return true;
    const authHeader = String(req.headers.authorization || '').trim();
    if (authHeader.toLowerCase().startsWith('bearer ')) {
      const bearer = authHeader.slice(7).trim();
      if (verifySecret(bearer)) return true;
    }
    const cookies = parseCookieHeader(
      typeof req.headers.cookie === 'string' ? req.headers.cookie : undefined
    );
    return verifySessionValue(cookies[SESSION_COOKIE_NAME]);
  };

  const buildSetCookieHeader = (
    req: IncomingMessage,
    value: string,
    maxAgeSec = ttlSeconds
  ): string => {
    const attrs = [
      `${SESSION_COOKIE_NAME}=${encodeURIComponent(value)}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Lax',
      `Max-Age=${Math.max(0, Math.floor(maxAgeSec))}`,
    ];
    if (isSecureRequest(req, cookieSecureMode)) {
      attrs.push('Secure');
    }
    return attrs.join('; ');
  };

  const buildClearCookieHeader = (req: IncomingMessage): string => {
    return buildSetCookieHeader(req, '', 0);
  };

  const checkRateLimit = (clientKey: string): { allowed: boolean; retryAfterSec?: number } => {
    const now = Date.now();
    const rec = failedByClient.get(clientKey);
    if (!rec) return { allowed: true };
    if (rec.resetAt <= now) {
      failedByClient.delete(clientKey);
      return { allowed: true };
    }
    if (rec.count >= MAX_FAILED_ATTEMPTS) {
      return { allowed: false, retryAfterSec: Math.ceil((rec.resetAt - now) / 1000) };
    }
    return { allowed: true };
  };

  const recordFailedAttempt = (clientKey: string): void => {
    const now = Date.now();
    const rec = failedByClient.get(clientKey);
    if (!rec || rec.resetAt <= now) {
      failedByClient.set(clientKey, { count: 1, resetAt: now + LOCK_WINDOW_MS });
    } else {
      rec.count += 1;
    }
  };

  const clearFailedAttempts = (clientKey: string): void => {
    failedByClient.delete(clientKey);
  };

  return {
    enabled,
    verifySecret,
    createSessionValue,
    verifySessionValue,
    isRequestAuthenticated,
    buildSetCookieHeader,
    buildClearCookieHeader,
    checkRateLimit,
    recordFailedAttempt,
    clearFailedAttempts,
  };
}
