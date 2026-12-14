'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');

// Load .env if present (Node >= 20.12 / 21.7 has process.loadEnvFile).
const envFile = path.join(ROOT, '.env');
if (fs.existsSync(envFile) && typeof process.loadEnvFile === 'function') {
  process.loadEnvFile(envFile);
}

const DATA_DIR = path.resolve(ROOT, process.env.DATA_DIR || 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

// Session/cookie signing secret. If not provided, generate once and persist it
// in the data dir so restarts don't log the admin out or invalidate device cookies.
function loadSecret() {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 32) {
    return process.env.SESSION_SECRET;
  }
  const file = path.join(DATA_DIR, '.secret');
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim();
  const secret = crypto.randomBytes(48).toString('hex');
  fs.writeFileSync(file, secret, { mode: 0o600 });
  return secret;
}

const isProd = process.env.NODE_ENV === 'production';

const config = {
  ROOT,
  DATA_DIR,
  isProd,
  port: parseInt(process.env.PORT || '3100', 10),
  host: process.env.HOST || '127.0.0.1',
  // Public origin used inside QR codes, e.g. https://twe-poll.mialokconsulting.com
  baseUrl: (process.env.BASE_URL || `http://localhost:${process.env.PORT || 3100}`).replace(/\/+$/, ''),
  // Express "trust proxy" setting. Default trusts a reverse proxy on loopback (nginx on same box).
  trustProxy: process.env.TRUST_PROXY || 'loopback',
  adminPassword: process.env.ADMIN_PASSWORD || '',
  adminPasswordHash: process.env.ADMIN_PASSWORD_HASH || '',
  sessionSecret: loadSecret(),
  sessionHours: parseInt(process.env.SESSION_HOURS || '12', 10),
  timeZone: 'America/New_York',
};

if (!config.adminPassword && !config.adminPasswordHash) {
  console.warn('[config] WARNING: neither ADMIN_PASSWORD_HASH nor ADMIN_PASSWORD is set; admin login is disabled.');
}

module.exports = config;
