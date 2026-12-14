'use strict';
const crypto = require('crypto');
const config = require('./config');

// ---------- cookies ----------
function parseCookies(req) {
  const out = {};
  const header = req.headers.cookie;
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (!(k in out)) {
      try { out[k] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* ignore bad cookie */ }
    }
  }
  return out;
}

function hmac(value) {
  return crypto.createHmac('sha256', config.sessionSecret).update(value).digest('base64url');
}

function sign(value) {
  return `${value}.${hmac(value)}`;
}

function unsign(signed) {
  if (typeof signed !== 'string') return null;
  const i = signed.lastIndexOf('.');
  if (i < 1) return null;
  const value = signed.slice(0, i);
  const expected = Buffer.from(hmac(value));
  const given = Buffer.from(signed.slice(i + 1));
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) return null;
  return value;
}

function secureCookies(req) {
  return config.isProd || req.secure;
}

// ---------- admin session ----------
const ADMIN_COOKIE = 'twe_admin';

function createAdminSession(res, req) {
  const exp = Date.now() + config.sessionHours * 3600 * 1000;
  const payload = Buffer.from(JSON.stringify({ exp, n: crypto.randomBytes(8).toString('hex') })).toString('base64url');
  res.cookie(ADMIN_COOKIE, sign(payload), {
    httpOnly: true, sameSite: 'strict', secure: secureCookies(req), path: '/', maxAge: config.sessionHours * 3600 * 1000,
  });
}

function clearAdminSession(res) {
  res.clearCookie(ADMIN_COOKIE, { path: '/' });
}

function isAdmin(req) {
  const value = unsign(parseCookies(req)[ADMIN_COOKIE]);
  if (!value) return false;
  try {
    const { exp } = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'));
    return typeof exp === 'number' && exp > Date.now();
  } catch { return false; }
}

function requireAdmin(req, res, next) {
  if (isAdmin(req)) return next();
  if (req.method === 'GET' && !req.path.endsWith('.json') && !req.path.endsWith('/partial')) {
    return res.redirect(`/admin/login?next=${encodeURIComponent(req.originalUrl)}`);
  }
  return res.status(401).send('Not signed in');
}

// ---------- password ----------
// Hash format: scrypt$<saltB64>$<hashB64>
function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}

function verifyPassword(password) {
  if (typeof password !== 'string' || !password) return false;
  if (config.adminPasswordHash) {
    const [alg, saltB64, hashB64] = config.adminPasswordHash.split('$');
    if (alg !== 'scrypt' || !saltB64 || !hashB64) return false;
    const expected = Buffer.from(hashB64, 'base64');
    const actual = crypto.scryptSync(password, Buffer.from(saltB64, 'base64'), expected.length);
    return crypto.timingSafeEqual(expected, actual);
  }
  if (config.adminPassword) {
    const a = crypto.createHash('sha256').update(password).digest();
    const b = crypto.createHash('sha256').update(config.adminPassword).digest();
    return crypto.timingSafeEqual(a, b);
  }
  return false;
}

// ---------- CSRF: same-origin check for state-changing admin requests ----------
// Admin cookie is SameSite=Strict; additionally require Origin/Referer to match Host.
function sameOrigin(req, res, next) {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  const host = req.get('host');
  const source = req.get('origin') || req.get('referer');
  if (source) {
    try {
      if (new URL(source).host === host) return next();
    } catch { /* fall through */ }
  }
  return res.status(403).send('Cross-site request blocked');
}

// ---------- device identity for vote de-duplication ----------
const DEVICE_COOKIE = 'twe_did';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function setDeviceCookie(req, res, id) {
  res.cookie(DEVICE_COOKIE, sign(id), {
    httpOnly: true, sameSite: 'lax', secure: secureCookies(req), path: '/', maxAge: 400 * 24 * 3600 * 1000,
  });
}

/**
 * Returns this browser's device id. Order of preference:
 *   1. the signed cookie,
 *   2. a fallback id the page script kept in localStorage (cookie was cleared/blocked),
 *   3. a brand-new id.
 * The cookie is (re)issued whenever it was missing.
 */
function ensureDeviceId(req, res, fallbackId) {
  const existing = unsign(parseCookies(req)[DEVICE_COOKIE]);
  if (existing && UUID_RE.test(existing)) return existing;
  const id = isUuid(fallbackId) ? fallbackId : crypto.randomUUID();
  setDeviceCookie(req, res, id);
  return id;
}

function isUuid(s) {
  return typeof s === 'string' && UUID_RE.test(s);
}

/** Keyed hash so raw IPs / fingerprints are never stored. */
function privacyHash(value) {
  if (!value) return null;
  return crypto.createHmac('sha256', config.sessionSecret).update(`pii:${value}`).digest('base64url').slice(0, 22);
}

// ---------- simple in-memory rate limiter (single process) ----------
function rateLimiter({ windowMs, max }) {
  const hits = new Map();
  setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
  }, windowMs).unref();
  return function limited(key) {
    const now = Date.now();
    let entry = hits.get(key);
    if (!entry || entry.reset <= now) {
      entry = { count: 0, reset: now + windowMs };
      hits.set(key, entry);
    }
    entry.count += 1;
    return entry.count > max;
  };
}

function securityHeaders(req, res, next) {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self'; style-src-attr 'unsafe-inline'; font-src 'self'; script-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  });
  if (config.isProd) res.set('Strict-Transport-Security', 'max-age=15552000');
  next();
}

module.exports = {
  parseCookies, sign, unsign, createAdminSession, clearAdminSession, isAdmin, requireAdmin,
  hashPassword, verifyPassword, sameOrigin, ensureDeviceId, isUuid, privacyHash, rateLimiter, securityHeaders,
};
